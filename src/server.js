"use strict";

const app = require("./app");

const port = Number(process.env.PORT) || 3000;

app.listen(port, () => {
  process.stdout.write(`Acronis API listening on port ${port}\n`);
});
