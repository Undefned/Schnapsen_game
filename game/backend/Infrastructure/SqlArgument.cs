using NpgsqlTypes;

namespace Schnapsen.Backend.Infrastructure;

/// <summary>
/// Один позиционный аргумент вызова SQL-функции с явным типом PostgreSQL.
/// </summary>
public readonly record struct SqlArgument(NpgsqlDbType Type, object? Value)
{
    public static SqlArgument Text(string? value) => new(NpgsqlDbType.Text, value);

    public static SqlArgument Int(int value) => new(NpgsqlDbType.Integer, value);

    /// <summary>INT-аргумент, который может быть NULL (например, необязательные параметры приглашения).</summary>
    public static SqlArgument NullableInt(int? value) => new(NpgsqlDbType.Integer, value);
}
