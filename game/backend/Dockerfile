# Контекст сборки — корень проекта (game/), чтобы корневой .env попадал в образ.
# Запуск: docker compose up -d --build backend
FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src

# Только csproj — слой restore кешируется, пока не менялись пакеты.
COPY backend/Schnapsen.Backend.csproj backend/
RUN dotnet restore ./backend/Schnapsen.Backend.csproj

COPY backend/ ./backend/
# Пакеты уже восстановлены; --no-restore гарантирует, что publish не ходит в сеть.
RUN dotnet publish ./backend/Schnapsen.Backend.csproj -c Release -o /app --no-restore

FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS runtime
WORKDIR /app
COPY --from=build /app ./

# Секреты не запекаются в образ: .env копируется только если он есть в контексте.
COPY .env* ./

ENV ASPNETCORE_URLS=http://+:8080
EXPOSE 8080

USER $APP_UID
ENTRYPOINT ["dotnet", "Schnapsen.Backend.dll"]
