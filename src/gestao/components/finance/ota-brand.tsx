import Image from "next/image";
import type { OtaChannel } from "@/gestao/lib/finance/ota-batches";
import styles from "./ota-batches.module.css";
import { gestaoPath } from "@/gestao/lib/base-path";

export function OtaBrand({ channel }: { channel: OtaChannel }) {
  return <span className={styles.otaBrand} data-channel={channel}>
    {channel === "decolar" ? <Image src={gestaoPath("/ota/decolar.svg")} alt="Decolar" width={96} height={26} unoptimized/> : null}
    {channel === "expedia" ? <><Image src={gestaoPath("/ota/expedia.svg")} alt="" aria-hidden="true" width={22} height={22} unoptimized/><span>Expedia</span></> : null}
    {channel === "booking" ? <span>Booking.com</span> : null}
    {channel === "airbnb" ? <><Image src={gestaoPath("/ota/airbnb.ico")} alt="" aria-hidden="true" width={24} height={24} unoptimized/><span>Airbnb</span></> : null}
  </span>;
}
