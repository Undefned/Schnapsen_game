using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Schnapsen.Backend.Infrastructure;

namespace Schnapsen.Backend.Infrastructure;

/// <summary>
/// Проактивное обновление токенов: перед обработкой запроса с Bearer-токеном,
/// если до конца access_token осталось меньше RefreshWindow и refresh ещё действует,
/// пара access/refresh ротируется в БД (сроки: access 7 дней, refresh 30 дней).
///
/// Новый access_token отдаётся клиенту в заголовке ответа X-Access-Token,
/// а сама SQL-функция и эндпоинты вызываются уже с НОВЫМ токеном, поэтому
/// запрос не падает 401 из-за только что заменённой старой пары.
/// Если клиент не сохранил новый токен — следующее обращение старым даст 401.
/// </summary>
public sealed class TokenRotationMiddleware
{
    public const string AccessTokenHeader = "X-Access-Token";

    private readonly RequestDelegate _next;
    private readonly ILogger<TokenRotationMiddleware> _logger;

    public TokenRotationMiddleware(RequestDelegate next, ILogger<TokenRotationMiddleware> logger)
    {
        _next = next;
        _logger = logger;
    }

    public async Task InvokeAsync(HttpContext context, TokenRotationService rotation)
    {
        var token = context.Request.GetAccessToken();
        if (token is not null && IsApiRequest(context))
        {
            try
            {
                var refreshed = await rotation.TryRotateAsync(token, context.RequestAborted);
                if (refreshed is not null)
                {
                    // Подменяем токен в запросе, чтобы SQL-функция работала уже с новой парой,
                    // и сообщаем новый access_token клиенту.
                    context.Request.Headers.Authorization = $"Bearer {refreshed}";
                    context.Response.OnStarting(() =>
                    {
                        context.Response.Headers[AccessTokenHeader] = refreshed;
                        return Task.CompletedTask;
                    });
                    _logger.LogInformation("Access token rotated proactively");
                }
            }
            catch (Exception exception)
            {
                // Обновление токена — не критичная операция: не валим сам запрос.
                _logger.LogWarning(exception, "Token rotation failed, request continues with the current token");
            }
        }

        await _next(context);
    }

    private static bool IsApiRequest(HttpContext context) =>
        context.Request.Path.StartsWithSegments("/api");
}
