import { createClient } from "@supabase/supabase-js";
import { getEnvOrThrow } from "@iclawagent/shared";

const supabaseUrl = getEnvOrThrow("SUPABASE_URL");
const supabaseKey = getEnvOrThrow("SUPABASE_SERVICE_ROLE_KEY");
const supabase = createClient(supabaseUrl, supabaseKey);

async function main() {
  const email = process.argv[2];
  if (!email) {
    console.error("Usage: npx tsx get-user.ts <email>");
    process.exit(1);
  }

  const { data: profiles, error: pErr } = await supabase
    .from("members")
    .select("*")
    .eq("email", email);
  console.log("Profiles:", profiles);

  if (profiles && profiles.length > 0) {
    const { data: instances, error: iErr } = await supabase
      .from("instances")
      .select("*")
      .eq("member_id", profiles[0].id);
    console.log("Instances:", instances, "Error:", iErr);
  }
}
main();
