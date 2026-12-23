psql --set=ON_ERROR_STOP=1 --username postgres --dbname shoply_sandbox <<'SQL'
\getenv app_password SHOPLY_SANDBOX_DB_PASSWORD
CREATE ROLE shoply_sandbox_app LOGIN PASSWORD :'app_password';
ALTER DATABASE shoply_sandbox OWNER TO shoply_sandbox_app;
SQL
