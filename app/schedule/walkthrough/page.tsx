import Booking from "../Booking";

export const metadata = {
  title: "1-hour home walkthrough | P5 Home Co",
  robots: { index: false, follow: false },
  referrer: "no-referrer" as const,
};

export default function Page() {
  return <Booking />;
}
