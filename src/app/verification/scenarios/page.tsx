import { ScenarioBuilder } from "@/components/verification/scenarios";
import { faultKinds } from "@/verification/types";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ fault?: string }>;
}) {
  const fault = (await searchParams).fault;
  return (
    <ScenarioBuilder initialFault={faultKinds.find((kind) => kind === fault)} />
  );
}
