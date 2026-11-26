import type { Config } from "@netlify/functions";
import { configInfo } from "../../lib/runs.js";

export default async () => Response.json(configInfo((k) => Netlify.env.get(k)));

export const config: Config = { path: "/api/config", method: "GET" };
