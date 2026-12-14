import Booking from "../Booking";

export const metadata = {
  title: "15-minute phone consultation | P5 Home Co",
  robots: { index: false, follow: false },
  referrer: "no-referrer" as const,
};

export default function Page() {
  return <Booking phone />;
}
