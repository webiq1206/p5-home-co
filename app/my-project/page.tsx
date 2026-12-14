import SiteChrome from "@/components/SiteChrome";
import Board from "./Board";
export const metadata={title:"My Project | P5 Home Co",robots:{index:false,follow:false},referrer:"no-referrer" as const};
export default function Page(){return <SiteChrome main><Board/></SiteChrome>}
