// Connects Google Analytics from settings you already have elsewhere, without showing them.
//   GA_PROPERTY_ID=... GA_SERVICE_ACCOUNT_KEY_BASE64=... node scripts/connect-analytics.mjs <campaign>
// Add a path after the campaign to read the key from a service account .json file instead.
import { readFileSync } from "node:fs";

const campaign = process.argv[2] ?? "";
const { GA_PROPERTY_ID: property, GA_SERVICE_ACCOUNT_KEY_BASE64, APP_PORT = "4321" } = process.env;
const file = process.argv[3] ? readFileSync(process.argv[3], "utf8") : GA_SERVICE_ACCOUNT_KEY_BASE64;
const stop = (message) => {
  console.error(message);
  process.exit(1);
};
if (!/^[a-z0-9-]+$/.test(campaign)) stop("Add the campaign name from the address bar");
if (!property) stop("GA_PROPERTY_ID is not set");
if (!file) stop("GA_SERVICE_ACCOUNT_KEY_BASE64 is not set. Hosts such as Vercel never give back a sensitive value, so pass a key file instead.");
for (let left = 12; ; left--) {
  const res = await fetch(`http://127.0.0.1:${APP_PORT}/api/${campaign}/connections`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ source: "analytics", property: property.trim(), file: file.trim() }),
  }).catch(() => stop("The app is not running"));
  const answer = await res.json();
  if (res.ok && !answer.error) break;
  if (!left || !/does not accept this key yet/.test(answer.error ?? "")) stop(answer.error ?? "It did not work");
  console.log("Waiting for Google to accept the new key");
  await new Promise((r) => setTimeout(r, 15_000));
}
console.log("Google Analytics is connected");
