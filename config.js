const { Sequelize } = require("sequelize");
module.exports = new Sequelize(
  "database",
  "root",
  "121212",
  {
    logging: false,
    // logging: console.log,
    dialect: "postgres",
    host: "yooapp.ru",
    port: 5432,
    pool: {
      max: 30,
      min: 0,
      acquire: 30000,
      idle: 10000,
    },
  }
);
