import Image from "next/image";
import { HUBSPOT_CALENDAR } from "@/app/lib/leads/scheduleLink";
import styles from "./Booking.module.css";

export default function Booking({ phone = false }: { phone?: boolean }) {
  const title = phone ? "Phone consultation" : "Home walkthrough";
  const duration = phone ? "15 minutes" : "1 hour";
  const configured = phone ? process.env.P5_PHONE_CALENDAR : process.env.P5_WALKTHROUGH_CALENDAR;
  // Only use dedicated, validated HubSpot scheduling pages. The shared
  // calendar requires visitors to change its initial 15 minute duration.
  const dedicated = configured && /^https:\/\/meetings-na2\.hubspot\.com\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)?$/.test(configured)
    && configured !== HUBSPOT_CALENDAR ? configured : null;
  const calendar = dedicated || HUBSPOT_CALENDAR;
  return (
    <main className={styles.page}>
      <header>
        <a href="/" aria-label="P5 Home Co home">
          <Image src="/brands/p5-home-co-lockup-light.svg" alt="P5 Home Co" width={145} height={38} unoptimized />
        </a>
        <a href="tel:+12084771169">(208) 477-1169</a>
      </header>
      <section aria-label="Appointment type" className={styles.choice}>
        <h1>{title}</h1>
        <p id="duration">{dedicated ? "Choose a date and time for" : phone ? "Pick a date and keep" : "Pick a date, then select"} <strong>{duration}</strong>{!phone && !dedicated ? " before choosing a time." : "."}</p>
      </section>
      <iframe title={title + " calendar"} aria-describedby="duration" src={calendar + "?embed=true"} referrerPolicy="no-referrer" />
      <footer>
        <a href="tel:+12084771169">Call P5 at (208) 477-1169</a>
        <a href={phone ? "/schedule/walkthrough" : "/schedule/phone"}>
          {phone ? "Switch to a 1-hour home walkthrough" : "Switch to a 15-minute phone call"}
        </a>
        <a href={calendar} target="_blank" rel="noopener noreferrer">Open calendar in a new tab ↗</a>
      </footer>
    </main>
  );
}
