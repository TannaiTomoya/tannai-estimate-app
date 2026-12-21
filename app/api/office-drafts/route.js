import { hagakiClient } from "@/lib/hagaki-server";
import { officeDraftRequest } from "@/lib/office-drafts";

export const dynamic = "force-dynamic";

export async function GET(request) {
  return officeDraftRequest(request, hagakiClient);
}

export async function PUT(request) {
  return officeDraftRequest(request, hagakiClient);
}

export async function DELETE(request) {
  return officeDraftRequest(request, hagakiClient);
}

export async function PATCH(request) {
  return officeDraftRequest(request, hagakiClient);
}
