import { RunView } from "@/components/verification/run";
export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <RunView key={id} id={id} />;
}
