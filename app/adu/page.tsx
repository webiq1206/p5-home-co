import ProjectStudio from "@/components/studio/ProjectStudio";
import planningPage from "@/components/studio/adu.json";
import SiteChrome from "@/components/SiteChrome";
import ProjectCover, { ProjectPlanner } from "@/components/ProjectCover";
import { withBrandPageMetadata } from "@/lib/brand-page-metadata";
import { serializeJsonLd } from "../structuredData";
import Footprint from "./Footprint";

const url = "https://p5homeco.com/adu";
const title = "Boise ADU Co | Backyard cottages and garage conversions";
const description = "Compare a detached ADU, an attached suite and a garage conversion in Boise and the Treasure Valley. Measure a footprint and request a site review from P5 Home Co.";
export const metadata = withBrandPageMetadata({
  title: { absolute: title }, description, alternates: { canonical: url },
  openGraph: { title, description, type: "website", url },
}, "/adu");
const schema = {
  "@context":"https://schema.org",
  "@graph":[
    {"@type":"WebPage","@id":url+"#webpage",url,name:title,description,
      isPartOf:{"@id":"https://p5homeco.com/#website"},mainEntity:{"@id":url+"#service"},
      inLanguage:"en-US",about:{"@id":"https://p5homeco.com/quote/adu/#organization"},
      publisher:{"@id":"https://p5homeco.com/#organization"},
      breadcrumb:{"@id":url+"#breadcrumbs"}},
    {"@type":"BreadcrumbList","@id":url+"#breadcrumbs",itemListElement:[
      {"@type":"ListItem",position:1,name:"P5 Home Co",item:"https://p5homeco.com/"},
      {"@type":"ListItem",position:2,name:"Boise ADU Co",item:url}
    ]},
    {"@type":"Service","@id":url+"#service",name:"ADU planning and construction",url,
      mainEntityOfPage:{"@id":url+"#webpage"},provider:{"@id":"https://p5homeco.com/#organization"},areaServed:["Boise, Idaho","Treasure Valley, Idaho"],
      serviceType:["Detached ADU","Attached suite","Garage conversion"]}
  ]
};

export default function Adu() {
  return <SiteChrome main>
    <script type="application/ld+json" dangerouslySetInnerHTML={{__html:serializeJsonLd(schema)}} />
    <ProjectCover brand="adu" />
    <ProjectStudio page={planningPage} />
    <div id="adu-options"><ProjectPlanner brand="adu" /></div>
    <section className="p5-adu-info">
      <h2>Planning a second home on your property</h2>
      <article><h3>Which ADU layout fits your property?</h3><div>
        <p>A detached cottage gives the two homes more separation. An attached suite makes sense when you want a separate entrance close to the main house. A conversion starts with space you already have, but you give up its current use.</p>
        <p>Compare the entrance, access to utilities and space left for parking or storage. Confirm what the property allows before settling on a layout.</p>
      </div></article>
      <article><h3>How much room do you have?</h3><Footprint /></article>
      <article><h3>Which team should I talk to?</h3><div>
        <p>Boise ADU Co is part of P5 Home Co. For a separate backyard home, start with Boise Construction Co. For a conversion inside a garage or basement, start with Boise Remodeling Co. P5 can route your request if you’re still comparing options.</p>
        <a href="https://boiseconstruction.co/services/adu">Detached cottages and guest houses</a><br/>
        <a href="https://boiseremodeling.co/services/adu">Conversions and attached units</a>
      </div></article>
      <article><h3>What should I bring?</h3><div>
        <p>A rough sketch with the existing buildings, property lines, driveway and possible entrance is a good start. Add photos of the yard or garage and any drawings you already have.</p>
        <p>Lot constraints, access and utility connections can change both the layout and budget. Confirm feasibility for the property before relying on a preliminary range.</p>
        <a href="/quote/adu">Request an ADU project review</a>
      </div></article>
    </section>
  </SiteChrome>;
}
