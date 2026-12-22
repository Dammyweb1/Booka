import Link from 'next/link'
import Image from 'next/image'
import { ArrowRight } from 'lucide-react'
import { TopNav } from '@/components/navigation/top-nav'
import { Footer } from '@/components/navigation/footer'
import { HowItWorks } from '@/components/landing/how-it-works'
import { BusinessFeatures } from '@/components/landing/business-features'
import { LandingScrollAnimations } from '@/components/landing/landing-scroll-animations'
import { TypewriterHeading } from '@/components/landing/typewriter-heading'

export default function LandingPage() {
  return (
    <div className="min-h-screen bg-[#f8f5f0] text-[#1e1c1a]">
      <LandingScrollAnimations />
      <TopNav />

      <main className="mx-auto max-w-[1240px] px-6 pb-20 pt-8 lg:px-10 lg:pt-14">
        {/* Hero Section */}
        <section className="grid items-center gap-10 lg:grid-cols-[0.95fr_1.05fr] lg:gap-12">
          <div data-scroll-reveal>
            <div className="mb-7 inline-flex items-center gap-2 rounded-full border border-[#ded8cf] bg-white/70 px-3.5 py-2 text-xs font-medium text-[#756f69]">
              <span className="size-2 rounded-full bg-[#dd7658]" />
              Booking, made simpler for your business
            </div>

            <TypewriterHeading />

            <p className="mt-8 max-w-[500px] text-lg leading-8 text-[#756f69]">
              A simple booking page and backoffice for independent service businesses. Share your link with clients, manage appointments, and keep your services and client details organized.
            </p>
            <div className="mt-9 flex flex-wrap items-center gap-3">
              <Link
                href="/onboarding"
                className="inline-flex items-center rounded-full bg-[#d46b4f] px-6 py-3.5 text-sm font-semibold text-white shadow-[0_10px_24px_rgba(212,107,79,.22)] transition hover:-translate-y-0.5 hover:bg-[#c66046]"
              >
                Get Started <ArrowRight className="ml-2 inline" size={16} />
              </Link>
            </div>
          </div>

          {/* Booka backoffice tablet and Android phone previews */}
          <div className="relative mx-auto flex w-full max-w-[640px] items-center justify-center lg:max-w-none">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-6 rounded-full bg-[radial-gradient(circle,rgba(212,107,79,0.12)_0%,rgba(248,245,240,0)_72%)]"
            />
            <Image
              src="/booka-backoffice-tablet.png"
              alt="Booka shown on a tablet and two Android phones, with the business backoffice, mobile appointments, and customer booking"
              width={1600}
              height={1200}
              sizes="(max-width: 1023px) 100vw, 52vw"
              loading="eager"
              fetchPriority="high"
              className="relative z-10 block h-auto w-full object-contain drop-shadow-[0_24px_48px_rgba(30,28,26,0.12)]"
            />
          </div>
        </section>
      </main>

      {/* Fullwidth About Booka Section */}
      <section id="about" className="w-full border-y border-[#ded5c7] bg-[#efe8df] py-20 lg:py-28">
        <div className="mx-auto max-w-[1240px] px-6 lg:px-10">
          <div className="grid items-center gap-10 lg:grid-cols-[0.88fr_1.12fr] lg:gap-12">
            <div data-about-copy>
              <p className="eyebrow text-[#d46b4f]">About Booka</p>
              <h2 className="section-title max-w-[560px]">
                Built for studios, salons, and <em>service pros.</em>
              </h2>
              <p className="mt-5 max-w-[520px] text-base leading-8 text-[#6b645c]">
                Booka turns your service menu into a direct booking experience—letting clients browse treatments, pick open time slots, and confirm appointments while your backoffice stays effortlessly organized.
              </p>

              <div className="mt-7 flex flex-wrap gap-2.5">
                {['Service menus', 'Live time slots', 'Instant confirmations'].map((item) => (
                  <span
                    key={item}
                    data-about-pill
                    className="inline-flex items-center gap-2 rounded-full border border-[#ded5c7] bg-[#fbfaf7] px-3.5 py-1.5 text-xs font-medium text-[#4a453f]"
                  >
                    <span className="size-1.5 rounded-full bg-[#d46b4f]" />
                    {item}
                  </span>
                ))}
              </div>
            </div>

            <div data-about-image className="mx-auto w-full max-w-[680px] lg:max-w-none">
              <Image
                src="/booka-about-services.png"
                alt="Illustration of Booka booking services connecting hair and braiding, spa and skincare, and barber and grooming appointments"
                width={1010}
                height={752}
                sizes="(max-width: 1023px) 100vw, 54vw"
                loading="lazy"
                className="block h-auto w-full object-contain"
              />
            </div>
          </div>
        </div>
      </section>

      {/* How it Works GSAP Section */}
      <HowItWorks />

      <BusinessFeatures />

      <Footer />
    </div>
  )
}
