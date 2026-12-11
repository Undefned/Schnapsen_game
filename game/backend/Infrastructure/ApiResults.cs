using System.Text.Json.Nodes;

namespace Schnapsen.Backend.Infrastructure;

/// <summary>
/// Превращает JSONB-ответ SQL-функции в HTTP-ответ.
/// Функции возвращают {"error": 401|403|404|409, "message": "..."} для ошибок —
/// такие ответы отдаются с соответствующим HTTP-статусом.
/// </summary>
public static class ApiResults
{
    public static IResult MissingAccessToken() =>
        Results.Json(
            new
            {
                error = StatusCodes.Status401Unauthorized,
                message = "Не передан заголовок Authorization: Bearer <access_token>"
            },
            statusCode: StatusCodes.Status401Unauthorized);

    public static IResult ToHttpResult(this JsonNode? node)
    {
        if (node is JsonObject jsonObject
            && jsonObject.TryGetPropertyValue("error", out var errorNode)
            && TryReadStatusCode(errorNode, out var statusCode))
        {
            return Results.Json(jsonObject, statusCode: statusCode);
        }

        return Results.Json(node);
    }

    /// <summary>
    /// Почти как ToHttpResult, но успешный ответ превращается в явный DTO
    /// (согласованные имена полей, все поля присутствуют, null вместо undefined).
    /// Если разобрать структуру не удалось — отдаётся исходный JSON.
    /// </summary>
    public static IResult ToMappedResult<TDto>(this JsonNode? node, Func<JsonNode?, TDto?> map)
        where TDto : class
    {
        if (node is JsonObject jsonObject
            && jsonObject.TryGetPropertyValue("error", out var errorNode)
            && TryReadStatusCode(errorNode, out var statusCode))
        {
            return Results.Json(jsonObject, statusCode: statusCode);
        }

        return map(node) is { } dto ? Results.Json(dto) : Results.Json(node);
    }

    private static bool TryReadStatusCode(JsonNode? node, out int statusCode)
    {
        statusCode = 0;

        if (node is not JsonValue value)
        {
            return false;
        }

        if (value.TryGetValue<int>(out var numericCode))
        {
            statusCode = numericCode;
        }
        else if (value.TryGetValue<string>(out var textCode) && int.TryParse(textCode, out var parsedCode))
        {
            statusCode = parsedCode;
        }

        return statusCode is >= 400 and <= 599;
    }
}
