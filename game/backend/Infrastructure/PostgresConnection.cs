using Npgsql;

namespace Schnapsen.Backend.Infrastructure;

/// <summary>
/// Собирает строку подключения без секретов в коде и appsettings.
///
/// Приоритет:
/// 1. ConnectionStrings:Postgres / ConnectionStrings__Postgres (если задана явно);
/// 2. PGHOST, PGPORT, PGDATABASE, PGUSER, PGPASSWORD;
/// 3. SCHNAPSEN_DB_PASSWORD из переменных окружения или корневого .env;
/// 4. значения по умолчанию из docker-compose.
/// </summary>
public static class PostgresConnection
{
    public const string DefaultHost = "127.0.0.1";
    public const int DefaultPort = 55432;
    public const string DefaultDatabase = "schnapsen_66";
    public const string DefaultUser = "gameuser";

    public static string Build(IConfiguration configuration)
    {
        var explicitConnectionString = configuration.GetConnectionString("Postgres");
        var builder = string.IsNullOrWhiteSpace(explicitConnectionString)
            ? new NpgsqlConnectionStringBuilder
            {
                Host = DefaultHost,
                Port = DefaultPort,
                Database = DefaultDatabase,
                Username = DefaultUser
            }
            : new NpgsqlConnectionStringBuilder(explicitConnectionString);

        builder.ApplicationName = "schnapsen-backend";

        if (Variable("PGHOST") is { } host)
        {
            builder.Host = host;
        }

        if (Variable("PGPORT") is { } port && int.TryParse(port, out var parsedPort))
        {
            builder.Port = parsedPort;
        }

        if (Variable("PGDATABASE") is { } database)
        {
            builder.Database = database;
        }

        if (Variable("PGUSER") is { } user)
        {
            builder.Username = user;
        }

        if ((Variable("PGPASSWORD") ?? Variable("SCHNAPSEN_DB_PASSWORD")) is { } password)
        {
            builder.Password = password;
        }

        return builder.ConnectionString;
    }

    /// <summary>
    /// Загружает корневой game/.env в конфигурацию.
    /// Переменные окружения процесса имеют приоритет над файлом.
    /// </summary>
    public static void LoadDotEnv(IConfiguration configuration)
    {
        var path = ResolveDotEnvPath();
        if (path is null)
        {
            return;
        }

        try
        {
            // AddIniFile читает KEY=VALUE и не перезаписывает уже заданные переменные окружения.
            ((IConfigurationBuilder)configuration).AddIniFile(path, optional: true, reloadOnChange: false);
        }
        catch (Exception exception)
        {
            Console.Error.WriteLine($"Не удалось прочитать {path}: {exception.Message}");
        }
    }

    private static string? ResolveDotEnvPath()
    {
        if (Variable("SCHNAPSEN_ENV_FILE") is { } explicitPath)
        {
            return File.Exists(explicitPath) ? Path.GetFullPath(explicitPath) : null;
        }

        foreach (var start in new[] { Directory.GetCurrentDirectory(), AppContext.BaseDirectory })
        {
            var directory = new DirectoryInfo(start);
            while (directory is not null)
            {
                var candidate = Path.Combine(directory.FullName, ".env");
                if (File.Exists(candidate))
                {
                    return candidate;
                }

                directory = directory.Parent;
            }
        }

        return null;
    }

    private static string? Variable(string name)
    {
        var value = Environment.GetEnvironmentVariable(name);
        return string.IsNullOrWhiteSpace(value) ? null : value;
    }
}
