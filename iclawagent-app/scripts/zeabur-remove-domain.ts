import { getEnvOrThrow } from "@iclawagent/shared";

async function main() {
  const token = getEnvOrThrow("ZEABUR_API_TOKEN");
  const apiUrl = "https://api.zeabur.com/graphql";

  const serviceId = process.argv[2];
  const envId = process.argv[3] || getEnvOrThrow("ZEABUR_ENVIRONMENT_ID_HIL");
  const domain = process.argv[4];

  if (!serviceId || !domain) {
    console.error("Usage: npx tsx zeabur-remove-domain.ts <serviceId> <envId> <domain>");
    process.exit(1);
  }

  const query = `mutation($d: String!) {
    removeDomain(domain: $d)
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
        d: domain,
      },
    }),
  });

  const json = await res.json();
  console.log(JSON.stringify(json, null, 2));
}

main();
