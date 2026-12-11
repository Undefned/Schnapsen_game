namespace Schnapsen.Backend.Infrastructure;

public static class HttpRequestExtensions
{
    private const string BearerPrefix = "Bearer ";

    /// <summary>
    /// Достаёт access_token из заголовка Authorization: Bearer &lt;token&gt;.
    /// </summary>
    public static string? GetAccessToken(this HttpRequest request)
    {
        var header = request.Headers["Authorization"].ToString();
        if (string.IsNullOrWhiteSpace(header)
            || !header.StartsWith(BearerPrefix, StringComparison.OrdinalIgnoreCase))
        {
            return null;
        }

        var token = header[BearerPrefix.Length..].Trim();
        return token.Length == 0 ? null : token;
    }
}
