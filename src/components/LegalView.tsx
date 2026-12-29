import { useEffect } from 'react';
import { ArrowLeft, FileText } from 'lucide-react';

type PolicySection = {
  title: string;
  paragraphs: string[];
};

const policies = {
  terms: {
    path: '/terms-of-use',
    title: 'Terms of Use',
    intro: 'Rules for using the EXALT storefront, community features, and desktop launcher.',
    sections: [
      {
        title: 'Accounts and access',
        paragraphs: [
          'Some features require an account through Google sign-in. Keep your account credentials secure and make sure information you submit is accurate and lawful to share.',
          'You are responsible for activity performed through your account, subject to applicable law and any account recovery or security process EXALT provides.',
        ],
      },
      {
        title: 'Store listings and downloads',
        paragraphs: [
          'Games and apps may be submitted by independent developers. Listing details, system requirements, ownership rights, and support are supplied by the publisher and may vary by release.',
          'Review a release description and requirements before downloading. Do not copy, redistribute, reverse engineer, or use a release except as permitted by its publisher and applicable law.',
        ],
      },
      {
        title: 'Wallet, vouchers, and rewards',
        paragraphs: [
          'The platform may record wallet balances, voucher redemptions, achievements, and points. Voucher conditions are those shown when a voucher is issued or redeemed. Points and rewards are subject to the rules displayed for the relevant program.',
          'Direct wallet deposits are currently shown as paused in the EXALT wallet. Transfer or cash redemption of a balance or reward is subject to its program terms and applicable law.',
        ],
      },
      {
        title: 'Community and developer content',
        paragraphs: [
          'You retain rights in content you create, while giving EXALT permission to host and display it as needed to operate the features you use. You must have the rights and permissions required for everything you submit.',
          'Do not upload malware, infringing material, deceptive listings, or content that violates the Community and Developer Rules.',
        ],
      },
      {
        title: 'Third-party services and availability',
        paragraphs: [
          'EXALT may rely on third-party identity, hosting, storage, and publisher services. Their services and terms are controlled by those providers.',
          'Features, listings, and downloads may change or become unavailable. Nothing in these terms limits rights that cannot be limited under applicable law.',
        ],
      },
      {
        title: 'Changes to these terms',
        paragraphs: [
          'EXALT may update these terms as the service changes. Updated terms will show their revision date, and applicable law continues to apply.',
        ],
      },
    ] satisfies PolicySection[],
  },
  privacy: {
    path: '/privacy-policy',
    title: 'Privacy Policy',
    intro: 'Information EXALT uses to provide account, storefront, and community features.',
    sections: [
      {
        title: 'Information used by EXALT',
        paragraphs: [
          'When you sign in, Google/Firebase authentication may provide account identifiers and profile details such as your email address, display name, and profile image.',
          'Information you submit or create may include your profile, library and wishlist, reviews, community posts, friend connections, wallet and voucher records, achievements, developer applications, game listings, and support or report details.',
          'The web app may store preferences in browser storage. The desktop launcher may also keep launcher settings and local library information on your device.',
        ],
      },
      {
        title: 'How information is used',
        paragraphs: [
          'Information is used to authenticate accounts, provide requested platform features, maintain libraries and community content, process voucher or reward activity, support developers, protect the service, and troubleshoot issues.',
        ],
      },
      {
        title: 'Service providers and external links',
        paragraphs: [
          'EXALT uses Google Firebase services for authentication and data storage. Hosting, storage, and other providers may process information to deliver the service.',
          'News stories, game publishers, and other external links lead to third-party services. Their own privacy terms apply when you visit or interact with them.',
        ],
      },
      {
        title: 'Retention, security, and your choices',
        paragraphs: [
          'Information is kept for as long as needed to provide the service and meet applicable operational or legal requirements. The exact retention schedule and account-deletion process must be confirmed by the platform operator.',
          'You can sign out and manage some profile or browser settings in the app. For access, correction, or deletion requests, an official privacy contact must be supplied before this policy is published.',
        ],
      },
      {
        title: 'Policy details to confirm',
        paragraphs: [
          'The responsible entity, privacy contact, retention periods, applicable privacy rights, and governing jurisdictions should be clearly identified by the platform operator.',
        ],
      },
    ] satisfies PolicySection[],
  },
  refunds: {
    path: '/refunds-and-vouchers',
    title: 'Refunds and Vouchers',
    intro: 'Guidance for voucher redemption, wallet records, rewards, and digital releases.',
    sections: [
      {
        title: 'Vouchers',
        paragraphs: [
          'Use a voucher only through the EXALT account and redemption flow for which it was issued. Any expiry, eligibility, or redemption conditions should be shown with the voucher.',
          'If a voucher does not work or appears to have been redeemed incorrectly, keep the code and any receipt or message and use the official EXALT contact channel for help.',
        ],
      },
      {
        title: 'Wallet and points',
        paragraphs: [
          'The wallet currently indicates that direct deposits are paused. Voucher credits, wallet entries, and points may be corrected when an error or unauthorized activity is identified, subject to applicable law.',
          'Points and achievement rewards are platform records; do not assume they are cash or transferable unless the applicable program terms expressly say so.',
        ],
      },
      {
        title: 'Digital purchases and refund requests',
        paragraphs: [
          'Refund eligibility for a paid release depends on the seller, transaction details, and consumer protections that apply where you live. This policy does not create a blanket no-refund rule or promise a specific review period.',
          'The platform operator must publish the correct request channel and any release-specific refund process before this policy is relied on.',
        ],
      },
    ] satisfies PolicySection[],
  },
  community: {
    path: '/community-and-developer-rules',
    title: 'Community and Developer Rules',
    intro: 'Standards for community participation and publishing games or apps on EXALT.',
    sections: [
      {
        title: 'Respectful participation',
        paragraphs: [
          'Do not harass, threaten, impersonate, expose private information about, or target other people. Do not use community features for spam, scams, or unlawful activity.',
        ],
      },
      {
        title: 'Safe and lawful releases',
        paragraphs: [
          'Developers must have the rights needed to publish their software, artwork, trailers, and descriptions. Listings must be accurate about ownership, supported systems, download size, and material requirements.',
          'Do not submit malware, credential theft, unauthorized data collection, or files designed to damage or compromise a player’s device.',
        ],
      },
      {
        title: 'Moderation and reports',
        paragraphs: [
          'Use available reporting features for suspected abuse, unsafe downloads, or rights violations. EXALT may review reports and restrict content or accounts where appropriate and permitted by law.',
          'A review or listing on EXALT is not a guarantee of a publisher’s identity, software quality, ongoing support, or compatibility.',
        ],
      },
    ] satisfies PolicySection[],
  },
} as const;

export type LegalDocument = keyof typeof policies;

export function getLegalDocument(pathname: string): LegalDocument | null {
  const match = (Object.keys(policies) as LegalDocument[]).find((key) => policies[key].path === pathname);
  return match || null;
}

export function getLegalPath(document: LegalDocument): string {
  return policies[document].path;
}

export function LegalView({ document, onBack }: { document: LegalDocument; onBack: () => void }) {
  const policy = policies[document];

  useEffect(() => {
    const previousTitle = window.document.title;
    window.document.title = `${policy.title} | EXALT`;
    return () => {
      window.document.title = previousTitle;
    };
  }, [policy.title]);

  return (
    <article className="mx-auto max-w-4xl space-y-8 pb-16">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-sm text-[#D0D5DD] transition-colors hover:border-[#B8FF2C]/40 hover:text-[#F1F3F5]"
      >
        <ArrowLeft className="h-4 w-4" />
        <span>Back to EXALT</span>
      </button>

      <header className="rounded-2xl border border-white/[0.08] bg-gradient-to-br from-[#141A20] to-[#0D1015] p-6 sm:p-9">
        <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-[0.14em] text-[#B8FF2C]">
          <FileText className="h-4 w-4" />
          <span>EXALT policies · Last updated 29 December 2026</span>
        </div>
        <h1 className="font-display mt-3 text-4xl font-bold tracking-tight text-[#F1F3F5] sm:text-5xl">
          {policy.title}
        </h1>
        <p className="mt-3 max-w-2xl text-sm leading-relaxed text-[#98A2B3]">{policy.intro}</p>
      </header>

      <div className="space-y-4">
        {policy.sections.map((section, index) => (
          <section
            key={section.title}
            className="rounded-xl border border-white/[0.08] bg-[#111419] p-5 sm:p-7"
          >
            <p className="text-xs font-mono text-[#667085]">{String(index + 1).padStart(2, '0')}</p>
            <h2 className="font-display mt-1 text-2xl font-semibold text-[#F1F3F5]">{section.title}</h2>
            <div className="mt-3 space-y-3 text-sm leading-relaxed text-[#98A2B3]">
              {section.paragraphs.map((paragraph) => (
                <p key={paragraph}>{paragraph}</p>
              ))}
            </div>
          </section>
        ))}
      </div>
    </article>
  );
}
