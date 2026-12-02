// Copie les vues EJS et les fichiers statiques du dashboard dans dist/ apres la compilation TypeScript.
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
for (const dir of ["views", "public"]) {
  const from = path.join(root, "src", "web", dir);
  const to = path.join(root, "dist", "web", dir);
  fs.rmSync(to, { recursive: true, force: true });
  fs.cpSync(from, to, { recursive: true });
}
console.log("[build] vues et fichiers statiques copies dans dist/web");
