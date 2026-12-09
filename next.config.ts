import type { NextConfig } from "next";
import { withWorkflow } from "workflow/next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["libfx", "pg"],
};

export default withWorkflow(nextConfig);
