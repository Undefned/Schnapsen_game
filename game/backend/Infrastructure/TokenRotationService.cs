using System.Security.Cryptography;
using Npgsql;
using NpgsqlTypes;

namespace Schnapsen.Backend.Infrastructure;

/// <summary>
/// Проактивное обновление токенов (таблица schnapsen.Tokens).
///
/// Сроки: access 7 дней, refresh 30 дней.
/// Если до конца access_token осталось меньше окна обновления (RefreshWindow, 10 минут)
/// и refresh ещё жив — пара ротируется в той же строке Tokens: новый access_token
/// и новый refresh_token, старые значения перестают работать.
///
/// ВАЖНО: таблица Tokens хранит TIMESTAMP (без таймзоны), а SQL-функции пишут/сравнивают
/// значения в UTC (SET timezone='UTC'). Поэтому здесь на каждом соединении
/// принудительно ставится TimeZone=UTC, и в запросе тоже.
/// </summary>
public sealed class TokenRotationService
{
    public static readonly TimeSpan AccessLifetime = TimeSpan.FromDays(7);
    public static readonly TimeSpan RefreshLifetime = TimeSpan.FromDays(30);
    public static readonly TimeSpan RefreshWindow = TimeSpan.FromMinutes(10);

    private readonly NpgsqlDataSource _dataSource;

    public TokenRotationService(NpgsqlDataSource dataSource)
    {
        _dataSource = dataSource;
    }

    /// <summary>
    /// Вызывается до SQL-функции. Если токен близок к истечению и refresh валиден —
    /// ротирует пару и возвращает новый access_token; иначе null.
    /// </summary>
    public async Task<string?> TryRotateAsync(string accessToken, CancellationToken cancellationToken)
    {
        await using var connection = await _dataSource.OpenConnectionAsync(cancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(cancellationToken);

        long rowId;
        await using (var select = new NpgsqlCommand(
            """
            SELECT id
            FROM schnapsen.Tokens
            WHERE access_token = $1
              AND access_expires > (clock_timestamp() AT TIME ZONE 'UTC')
              AND access_expires <= (clock_timestamp() AT TIME ZONE 'UTC') + make_interval(secs => $2)
              AND refresh_expires > (clock_timestamp() AT TIME ZONE 'UTC')
            FOR UPDATE
            """, connection, transaction))
        {
            select.Parameters.Add(new NpgsqlParameter { NpgsqlDbType = NpgsqlDbType.Text, Value = accessToken });
            select.Parameters.Add(new NpgsqlParameter { NpgsqlDbType = NpgsqlDbType.Double, Value = RefreshWindow.TotalSeconds });

            var found = await select.ExecuteScalarAsync(cancellationToken);
            if (found is null)
            {
                await transaction.RollbackAsync(cancellationToken);
                return null;
            }

            rowId = Convert.ToInt64(found);
        }

        var newAccess = RandomToken();
        var newRefresh = RandomToken();

        await using (var update = new NpgsqlCommand(
            """
            UPDATE schnapsen.Tokens
            SET access_token = $1,
                refresh_token = $2,
                access_expires = (clock_timestamp() AT TIME ZONE 'UTC') + make_interval(secs => $3),
                refresh_expires = (clock_timestamp() AT TIME ZONE 'UTC') + make_interval(secs => $4)
            WHERE id = $5
            """, connection, transaction))
        {
            update.Parameters.Add(new NpgsqlParameter { NpgsqlDbType = NpgsqlDbType.Text, Value = newAccess });
            update.Parameters.Add(new NpgsqlParameter { NpgsqlDbType = NpgsqlDbType.Text, Value = newRefresh });
            update.Parameters.Add(new NpgsqlParameter { NpgsqlDbType = NpgsqlDbType.Double, Value = AccessLifetime.TotalSeconds });
            update.Parameters.Add(new NpgsqlParameter { NpgsqlDbType = NpgsqlDbType.Double, Value = RefreshLifetime.TotalSeconds });
            update.Parameters.Add(new NpgsqlParameter { NpgsqlDbType = NpgsqlDbType.Bigint, Value = rowId });

            await update.ExecuteNonQueryAsync(cancellationToken);
        }

        await transaction.CommitAsync(cancellationToken);
        return newAccess;
    }

    private static string RandomToken()
    {
        Span<byte> bytes = stackalloc byte[32];
        RandomNumberGenerator.Fill(bytes);
        return Convert.ToHexString(bytes).ToLowerInvariant();
    }
}
