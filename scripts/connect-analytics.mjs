// Connects Google Analytics from settings you already have elsewhere, without showing them.
//   GA_PROPERTY_ID=... GA_SERVICE_ACCOUNT_KEY_BASE64=... node scripts/connect-analytics.mjs <campaign>
const campaign = process.argv[2] ?? "";
const { GA_PROPERTY_ID: property, GA_SERVICE_ACCOUNT_KEY_BASE64: file, APP_PORT = "4321" } = process.env;
const stop = (message) => {
  console.error(message);
  process.exit(1);
};
if (!/^[a-z0-9-]+$/.test(campaign)) stop("Add the campaign name from the address bar");
if (!property || !file) stop("GA_PROPERTY_ID and GA_SERVICE_ACCOUNT_KEY_BASE64 are not set");
const res = await fetch(`http://127.0.0.1:${APP_PORT}/api/${campaign}/connections`, {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ source: "analytics", property: property.trim(), file: file.trim() }),
}).catch(() => stop("The app is not running"));
const answer = await res.json();
if (!res.ok || answer.error) stop(answer.error ?? "It did not work");
console.log("Google Analytics is connected");
