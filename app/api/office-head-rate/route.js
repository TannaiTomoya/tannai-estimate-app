import { hagakiClient } from "@/lib/hagaki-server";
import { officeRateRequest } from "@/lib/office-rate";

export const dynamic = "force-dynamic";

export async function GET(request) {
  return officeRateRequest(request, hagakiClient);
}

export async function PATCH(request) {
  return officeRateRequest(request, hagakiClient);
}
