import type { Config } from "@netlify/functions";
import { listRequisitions } from "../../lib/workday.js";

// Open requisitions to start a search from. Sample data until Workday is connected.
export default async () => Response.json(await listRequisitions());

export const config: Config = { path: "/api/workday/requisitions", method: "GET" };
