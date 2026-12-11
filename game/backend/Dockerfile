# Контекст сборки — корень проекта (game/), чтобы корневой .env попадал в образ.
# Запуск: docker compose up -d --build backend
FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src

# obj/ тоже нужен: там лежит project.assets.json от restore.
COPY backend/Schnapsen.Backend.csproj backend/
COPY backend/obj/project.assets.json backend/obj/
RUN dotnet restore ./backend/Schnapsen.Backend.csproj

COPY backend/ ./backend/
# Без --no-restore: publish сам сверяет пакеты с NuGet и не падает на NETSDK1064.
RUN dotnet publish ./backend/Schnapsen.Backend.csproj -c Release -o /app

FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS runtime
WORKDIR /app
COPY --from=build /app ./

# Секреты не запекаются в образ: .env копируется только если он есть в контексте.
COPY .env* ./

ENV ASPNETCORE_URLS=http://+:8080
EXPOSE 8080

USER $APP_UID
ENTRYPOINT ["dotnet", "Schnapsen.Backend.dll"]
