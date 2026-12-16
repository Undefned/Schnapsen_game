using Microsoft.OpenApi;
using Npgsql;
using Schnapsen.Backend.Endpoints;
using Schnapsen.Backend.Infrastructure;

var builder = WebApplication.CreateBuilder(args);

// Секреты (в частности SCHNAPSEN_DB_PASSWORD) берутся из корневого game/.env;
// переменные окружения процесса имеют приоритет над файлом.
PostgresConnection.LoadDotEnv(builder.Configuration);

builder.Services.AddSingleton<SqlFunctionExecutor>();
builder.Services.AddSingleton<TokenRotationService>(sp =>
    new TokenRotationService(sp.GetRequiredService<SqlFunctionExecutor>().DataSource));
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen(options =>
{
    options.SwaggerDoc("v1", new OpenApiInfo
    {
        Title = "Schnapsen 66 API",
        Version = "v1",
        Description = "Тонкая HTTP-обёртка над SQL-функциями схемы schnapsen. "
                      + "Вся игровая логика находится в PostgreSQL, бекенд только передаёт аргументы "
                      + "и превращает JSONB-ответы в HTTP-статусы."
    });

    options.AddSecurityDefinition("Bearer", new OpenApiSecurityScheme
    {
        Name = "Authorization",
        In = ParameterLocation.Header,
        Type = SecuritySchemeType.Http,
        Scheme = "bearer",
        BearerFormat = "Opaque",
        Description = "access_token из /api/auth/register или /api/auth/login."
    });

    options.AddSecurityRequirement(document => new OpenApiSecurityRequirement
    {
        [new OpenApiSecuritySchemeReference("Bearer", document)] = []
    });
});

builder.Services.AddCors(options =>
{
    options.AddDefaultPolicy(policy => policy
        .AllowAnyOrigin()
        .AllowAnyHeader()
        .AllowAnyMethod()
        .WithExposedHeaders(TokenRotationMiddleware.AccessTokenHeader));
});

var app = builder.Build();

app.UseSwagger();
app.UseSwaggerUI(options =>
{
    options.SwaggerEndpoint("/swagger/v1/swagger.json", "Schnapsen 66 API v1");
});

app.UseCors();

app.UseMiddleware<TokenRotationMiddleware>();

app.Use(async (context, next) =>
{
    try
    {
        await next(context);
    }
    catch (NpgsqlException exception) when (!context.Response.HasStarted)
    {
        app.Logger.LogError(exception, "PostgreSQL request failed");
        context.Response.Clear();
        context.Response.StatusCode = StatusCodes.Status503ServiceUnavailable;
        await context.Response.WriteAsJsonAsync(new
        {
            error = StatusCodes.Status503ServiceUnavailable,
            message = "База данных недоступна",
            detail = exception.Message
        });
    }    catch (Exception exception) when (!context.Response.HasStarted)
    {
        app.Logger.LogError(exception, "Unhandled exception");
        context.Response.Clear();
        context.Response.StatusCode = StatusCodes.Status500InternalServerError;
        await context.Response.WriteAsJsonAsync(new
        {
            error = StatusCodes.Status500InternalServerError,
            message = "Внутренняя ошибка сервера"
        });
    }
});

app.MapGet("/", () => Results.Redirect("/swagger"))
    .ExcludeFromDescription();

app.MapGet("/api/health", async (SqlFunctionExecutor db, CancellationToken cancellationToken) =>
    {
        var info = await db.CheckHealthAsync(cancellationToken);
        return Results.Json(new { ok = true, app = "schnapsen-backend", database = info });
    })
    .WithTags("Health")
    .WithSummary("Проверка подключения к PostgreSQL")
    .Produces(StatusCodes.Status200OK)
    .Produces(StatusCodes.Status503ServiceUnavailable);

app.MapAuthEndpoints();
app.MapGameEndpoints();
app.MapInvitationEndpoints();

app.Run();
