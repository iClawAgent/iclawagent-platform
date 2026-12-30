import { getEnvOrThrow } from "@iclawagent/shared";

async function main() {
  const token = getEnvOrThrow("ZEABUR_API_TOKEN");
  const apiUrl = "https://api.zeabur.com/graphql";

  const serviceId = process.argv[2];
  const envId = process.argv[3] || getEnvOrThrow("ZEABUR_ENVIRONMENT_ID_HIL");

  if (!serviceId) {
    console.error("Usage: npx tsx zeabur-check-status.ts <serviceId> [envId]");
    process.exit(1);
  }

  const query = `query($s: ObjectID!, $e: ObjectID!) {
    service(_id: $s) {
      status(environmentID: $e)
      domains(environmentID: $e) {
        domain
      }
    }
  }`;

  const res = await fetch(apiUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      query,
      variables: {
        s: serviceId,
        e: envId,
      },
    }),
  });

  const json = await res.json();
  console.log(JSON.stringify(json, null, 2));
}

main();
