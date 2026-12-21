import { officePage } from "@/lib/office-page";
export const dynamic = "force-dynamic";
export async function GET() { return officePage("head"); }
