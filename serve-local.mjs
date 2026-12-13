import https from "node:https";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const certDir = path.join(os.homedir(), ".office-addin-dev-certs");
const key = fs.readFileSync(path.join(certDir, "localhost.key"));
const cert = fs.readFileSync(path.join(certDir, "localhost.crt"));

const distDir = path.resolve(import.meta.dirname, "dist");
const port = 3000;

const mime = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".svg": "image/svg+xml",
};

const server = https.createServer({ key, cert }, (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "*");

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    return res.end();
  }

  const url = new URL(req.url, `https://localhost:${port}`);
  let rel = url.pathname.replace(/^\/+/, "");
  if (!rel || rel === "") rel = "taskpane.html";

  const filePath = path.join(distDir, rel);

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404, { "Content-Type": "text/plain" });
    return res.end("404 Not Found");
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = mime[ext] ?? "application/octet-stream";

  res.writeHead(200, { "Content-Type": contentType });
  fs.createReadStream(filePath).pipe(res);
});

server.listen(port, () => {
  console.log(`Excel Add-in HTTPS server running at https://localhost:${port}/taskpane.html`);
});
