import type { Config } from "@netlify/functions";
import { appStore } from "../../lib/netlify-stores.js";
import { sendFeedbackDigests } from "../../lib/notify.js";

// Every 10 minutes: email recruiters a digest of new feedback on their shared links.
export default async () => {
  const done = await sendFeedbackDigests(appStore("accounts"));
  if (done.length) console.log("feedback digests", JSON.stringify(done));
};

export const config: Config = { schedule: "*/10 * * * *" };
