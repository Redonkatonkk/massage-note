// Worker tests replay fixed business dates through `X-Device-Time`; production limits the device clock to ten
// minutes from the server's (apps/api/src/common/device-clock.ts). Tests of that limit restore it locally.
import { deviceClockPolicy } from "../../../api/src/common/device-clock.ts";

deviceClockPolicy.maxSkewMs = Number.POSITIVE_INFINITY;
