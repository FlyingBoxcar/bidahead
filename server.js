const http = require("node:http"), fs = require("node:fs"), path = require("node:path");
const page = fs.readFileSync(path.join(__dirname, "index.html"));
http.createServer((req, res) => {
  res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=300" });
  res.end(req.method === "HEAD" ? undefined : page);
}).listen(process.env.PORT || 3000);
