import Dashboard from "./dashboard";
import { BackendLogin } from "./backend-login";
import { accessCodeRequired } from "../lib/backend-access";
export const dynamic = "force-dynamic";
export default function Home() {
  // The access-code screen only appears for a private deployment that sets DISTILLATE_ACCESS_CODE.
  return process.env.DISTILLATE_WEB_ORIGIN && accessCodeRequired() ? <BackendLogin><Dashboard privacyHref="/privacy"/></BackendLogin> : <Dashboard privacyHref="/privacy"/>;
}
