import { COMPUTERS_ENDPOINT } from "../../../../packages/platform-client/src/api.ts";

export const COMPUTERS = process.env.EXPO_PUBLIC_COMPUTERS_ENDPOINT || COMPUTERS_ENDPOINT;
