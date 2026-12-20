import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { ContentPlaceholder } from "@/components/ui/Pending";

export const metadata: Metadata = pageMetadata({
  title: "Privacy",
  description: "How CALIX handles the information you send through this website, including the enquiry form.",
  path: "/privacy",
});

/**
 * Facts below describe what this website actually does today. The legal
 * notice itself needs legal review (docs/content-gaps.md).
 */
export default function PrivacyPage() {
  return (
    <div className="container-calix grid-calix pt-12 pb-24 lg:pt-20 lg:pb-32">
      <div className="col-span-4 md:col-span-8 lg:col-span-7">
        <h1>Privacy</h1>

        <div className="mt-10">
          <ContentPlaceholder
            title="Legal privacy notice"
            alwaysShow
            needed={[
              "Legal entity name and contact details of the data controller",
              "Lawful basis for processing enquiries",
              "Retention period for enquiry emails",
              "Rights of individuals and how to exercise them",
              "Review by a qualified adviser for the markets CALIX serves",
            ]}
          />
        </div>

        <h2 className="mt-16 text-[34px]">What this website does today</h2>
        <ul className="rule-list mt-6">
          <li className="py-4">
            <p className="font-medium">Enquiry form</p>
            <p className="type-small">
              Collects your name, business email, company, optional website, the services you are interested in, your
              project goals, an optional budget range, your desired timeline and optional additional context. It is
              sent to CALIX by email so we can reply. It is not stored in a database.
            </p>
          </li>
          <li className="py-4">
            <p className="font-medium">Spam protection</p>
            <p className="type-small">
              To limit automated submissions, the server briefly uses a one-way hash of your connection address. The
              address itself is not stored or emailed.
            </p>
          </li>
          <li className="py-4">
            <p className="font-medium">Visit statistics</p>
            <p className="type-small">
              This website records its own visit statistics, without any third-party service. For each page you view it
              stores the time, the page, your IP address, how long the page was visible and in use, and how far you
              scrolled, together with your device type, browser, operating system, screen size, language and time zone,
              and the website that linked to this one. A cookie (calix_vid) recognises your browser when you return,
              for up to 400 days. Visits are deleted automatically after 13 months.
            </p>
          </li>
          <li className="py-4">
            <p className="font-medium">Fonts</p>
            <p className="type-small">Fonts are served from this website, so no request is made to a font provider.</p>
          </li>
        </ul>
      </div>
    </div>
  );
}
