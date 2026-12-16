using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Npgsql;

namespace Schnapsen.Backend.Infrastructure;

/// <summary>
/// Вызывает функции схемы schnapsen и возвращает их JSONB-результат.
/// Вся игровая логика живёт в SQL, поэтому бекенд только передаёт аргументы.
/// </summary>
public sealed class SqlFunctionExecutor : IAsyncDisposable
{
    private static readonly Regex FunctionNamePattern = new(
        "^[a-z][a-z0-9_]*$",
        RegexOptions.Compiled | RegexOptions.CultureInvariant);

    private readonly NpgsqlDataSource _dataSource;
    private readonly ILogger<SqlFunctionExecutor> _logger;

    public NpgsqlDataSource DataSource => _dataSource;

    public SqlFunctionExecutor(IConfiguration configuration, ILogger<SqlFunctionExecutor> logger)
    {
        _logger = logger;
        _dataSource = NpgsqlDataSource.Create(PostgresConnection.Build(configuration));
    }

    public async Task<JsonNode?> CallAsync(
        string functionName,
        CancellationToken cancellationToken,
        params SqlArgument[] arguments)
    {
        if (!FunctionNamePattern.IsMatch(functionName))
        {
            throw new ArgumentException($"Invalid SQL function name: {functionName}", nameof(functionName));
        }

        var placeholders = string.Join(", ", arguments.Select((_, index) => $"${index + 1}"));
        var sql = $"SELECT schnapsen.{functionName}({placeholders}) AS result";

        // TTL токенов передаём в SQL-функцию generate_tokens через настройки сессии
        // (см. PostgresConnection.Build -> Options=-c timezone=UTC).
        await using var command = _dataSource.CreateCommand(sql);
        foreach (var argument in arguments)
        {
            command.Parameters.Add(new NpgsqlParameter
            {
                NpgsqlDbType = argument.Type,
                Value = argument.Value ?? DBNull.Value
            });
        }

        _logger.LogDebug("Executing {Sql}", sql);
        var raw = await command.ExecuteScalarAsync(cancellationToken);
        return ParseResult(raw);
    }

    public async Task<JsonNode?> CheckHealthAsync(CancellationToken cancellationToken)
    {
        await using var command = _dataSource.CreateCommand(
            "SELECT jsonb_build_object('database', current_database(), 'user', current_user) AS result");
        var raw = await command.ExecuteScalarAsync(cancellationToken);
        return ParseResult(raw);
    }

    public ValueTask DisposeAsync() => _dataSource.DisposeAsync();

    private static JsonNode? ParseResult(object? raw)
    {
        if (raw is null or DBNull)
        {
            return null;
        }

        return JsonNode.Parse(raw as string ?? raw.ToString()!);
    }
}
