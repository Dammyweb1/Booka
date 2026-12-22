'use client'

import { useLayoutEffect } from 'react'
import gsap from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'

export function LandingScrollAnimations() {
  useLayoutEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

    gsap.registerPlugin(ScrollTrigger)

    const context = gsap.context(() => {
      gsap.utils.toArray<HTMLElement>('[data-scroll-reveal]').forEach((element) => {
        gsap.fromTo(
          element,
          { autoAlpha: 0, y: 28 },
          {
            autoAlpha: 1,
            y: 0,
            duration: 0.75,
            ease: 'power3.out',
            clearProps: 'transform,opacity,visibility',
            scrollTrigger: {
              trigger: element,
              start: 'top 88%',
              once: true,
            },
          }
        )
      })

      const aboutSection = document.getElementById('about')
      if (aboutSection) {
        const aboutTimeline = gsap.timeline({
          scrollTrigger: {
            trigger: aboutSection,
            start: 'top 82%',
            once: true,
          },
        })

        aboutTimeline
          .fromTo(
            '[data-about-copy]',
            { autoAlpha: 0, x: -28 },
            {
              autoAlpha: 1,
              x: 0,
              duration: 0.75,
              ease: 'power3.out',
              clearProps: 'transform,opacity,visibility',
            }
          )
          .fromTo(
            '[data-about-pill]',
            { autoAlpha: 0, y: 14 },
            {
              autoAlpha: 1,
              y: 0,
              duration: 0.45,
              stagger: 0.08,
              ease: 'power2.out',
              clearProps: 'transform,opacity,visibility',
            },
            '-=0.45'
          )
          .fromTo(
            '[data-about-image]',
            { autoAlpha: 0, scale: 0.94, y: 24 },
            {
              autoAlpha: 1,
              scale: 1,
              y: 0,
              duration: 0.85,
              ease: 'power3.out',
              clearProps: 'transform,opacity,visibility',
            },
            '-=0.6'
          )
      }
    })

    return () => context.revert()
  }, [])

  return null
}
