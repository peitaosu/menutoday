const path = require("node:path");

const root = __dirname;

module.exports = {
  apps: [
    {
      name: "menu-today-api",
      cwd: path.join(root, "apps/api"),
      script: "dist/server.js",
      env: {
        NODE_ENV: "production",
        PORT: "2221",
        DATABASE_PATH: path.join(root, "data/menu_today.db"),
        PHOTOS_DIR: path.join(root, "data/photos")
      }
    },
    {
      name: "menu-today-web",
      cwd: path.join(root, "apps/web"),
      script: path.join(root, "node_modules/.bin/next"),
      args: "start -p 2222",
      env: {
        NODE_ENV: "production",
        INTERNAL_API_URL: "http://127.0.0.1:2221"
      }
    }
  ]
};
