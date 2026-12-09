import { RepairView } from "@/components/verification/repair";
export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <RepairView key={id} id={id} />;
}
