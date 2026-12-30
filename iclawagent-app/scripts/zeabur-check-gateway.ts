import { getEnvOrThrow } from "@iclawagent/shared";

async function main() {
  const token = getEnvOrThrow("ZEABUR_API_TOKEN");
  const apiUrl = "https://api.zeabur.com/graphql";

  const serviceId = process.argv[2];
  const envId = process.argv[3] || getEnvOrThrow("ZEABUR_ENVIRONMENT_ID_HIL");
  const adminToken = process.argv[4];

  if (!serviceId || !adminToken) {
    console.error("Usage: npx tsx zeabur-check-gateway.ts <serviceId> <envId> <adminToken>");
    process.exit(1);
  }

  const query = `mutation($s: ObjectID!, $e: ObjectID!, $c: [String!]!) {
    executeCommand(serviceID: $s, environmentID: $e, command: $c) {
      exitCode
      output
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
        c: [
          "sh",
          "-c",
          `curl -s http://localhost:8080/admin/gateway/status -H 'X-Admin-Token: ${adminToken}'`
        ],
      },
    }),
  });

  const json = await res.json();
  console.log(JSON.stringify(json, null, 2));
}

main();
