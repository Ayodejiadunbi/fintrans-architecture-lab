import React, { useEffect, useRef, useState } from 'react';
import {
    ChevronLeft,
    ChevronRight,
    Pause,
    Play
} from 'lucide-react';

import globe from './assets/fintrans-globe-transparent.webp';
import connectivity from './assets/marketing/hero-connect.webp';
import assistant from './assets/marketing/hero-ai.webp';
import promoPhone from './assets/marketing/hero-banking.webp';
import worldwide from './assets/marketing/hero-pay.webp';

import express from './assets/marketing/app-express.webp';
import globalFinance from './assets/marketing/hero-global.webp';
import cards from './assets/marketing/app-cards.webp';
import insights from './assets/marketing/app-insights.webp';

const slides = [
    {
        title: 'Digital Banking for a',
        highlight: 'Borderless World.',
        description: 'Secure, inclusive and intelligent banking for individuals and businesses worldwide.',
        tagline: 'Connecting Africa to the World.',
        image: globe,
        alt: 'FinTrans Global signature globe connecting Africa to the world',
        destination: '#services',
        action: 'Explore Our Services'
    },
    {
        title: 'Your Money.',
        highlight: 'Multiple Currencies.',
        description: 'Discover multi-currency accounts and manage your finances across borders.',
        tagline: 'One platform. Endless possibilities.',
        image: promoPhone,
        alt: 'FinTrans mobile banking interface',
        destination: '#product-banking',
        action: 'Explore FinTrans Banking'
    },
    {
        title: 'Connecting Africa',
        highlight: 'to the World',
        description: 'Discover convenient international transfers and financial services designed for a connected world.',
        tagline: 'Bringing people and possibilities closer.',
        image: connectivity,
        alt: 'People connected across continents',
        destination: '#product-connect',
        action: 'Explore FinTrans Connect'
    },
    {
        title: 'Go Further',
        highlight: 'with FinTrans Express.',
        description: 'Discover our vision for professional international financial services for individuals and businesses.',
        tagline: 'Global ambitions. Financial possibilities.',
        image: express,
        alt: 'Professional international financial services',
        destination: '#product-express',
        action: 'Explore FinTrans Express'
    },
    {
        title: 'Global Finance.',
        highlight: 'Without Boundaries.',
        description: 'Explore foreign exchange, currency conversion and international financial management.',
        tagline: 'Your finances. A world of possibilities.',
        image: globalFinance,
        alt: 'International financial connectivity',
        destination: '#product-global-finance',
        action: 'Explore FinTrans Global Finance'
    },
    {
        title: 'Pay with',
        highlight: 'Greater Confidence',
        description: 'Discover digital payments, protected purchases and innovative payment solutions.',
        tagline: 'Your payments. Your peace of mind.',
        image: worldwide,
        alt: 'Connected global financial network',
        destination: '#product-pay',
        action: 'Explore FinTrans Pay'
    },
    {
        title: 'Your Cards.',
        highlight: 'Your Control.',
        description: 'Discover virtual and physical card services, spending controls and card security.',
        tagline: 'Designed for everyday possibilities.',
        image: cards,
        alt: 'FinTrans payment card services',
        destination: '#product-cards',
        action: 'Explore FinTrans Cards'
    },
    {
        title: 'Understand More.',
        highlight: 'Manage Money Better.',
        description: 'Explore spending insights, budgeting tools and intelligent financial summaries.',
        tagline: 'Better insights. Better decisions.',
        image: insights,
        alt: 'Financial analytics and spending insights',
        destination: '#product-insights',
        action: 'Explore FinTrans Insights'
    },
    {
        title: 'Smarter Banking',
        highlight: 'with FinTrans AI',
        description: 'Discover intelligent financial guidance and convenient assistance across FinTrans services.',
        tagline: 'Intelligence meets finance.',
        image: assistant,
        alt: 'FinTrans intelligent financial assistant',
        destination: '#product-ai',
        action: 'Explore FinTrans AI'
    }
];

export function PublicHero({ onRegister }) {
    const [active, setActive] = useState(0);
    const [paused, setPaused] = useState(false);
    const [focused, setFocused] = useState(false);
    const [reducedMotion, setReducedMotion] = useState(
        () => window.matchMedia(
            '(prefers-reduced-motion: reduce)'
        ).matches
    );

    const touchStart = useRef(null);

    useEffect(() => {
        const preference = window.matchMedia(
            '(prefers-reduced-motion: reduce)'
        );

        const update = event => {
            setReducedMotion(event.matches);
        };

        preference.addEventListener('change', update);

        return () => {
            preference.removeEventListener('change', update);
        };
    }, []);

    useEffect(() => {
        if (paused || focused || reducedMotion) {
            return;
        }

        const timer = window.setInterval(() => {
            setActive(current =>
                (current + 1) % slides.length
            );
        }, 3000);

        return () => window.clearInterval(timer);
    }, [paused, focused, reducedMotion, active]);

    const move = direction => {
        setActive(current =>
            (current + direction + slides.length) %
            slides.length
        );
    };

    const slide = slides[active];

    return (
        <section
            className="public-hero-carousel"
            aria-label="Discover FinTrans Global"
            aria-roledescription="carousel"
            onFocusCapture={() => setFocused(true)}
            onBlurCapture={event => {
                if (!event.currentTarget.contains(
                    event.relatedTarget
                )) {
                    setFocused(false);
                }
            }}
            onTouchStart={event => {
                touchStart.current =
                    event.changedTouches[0].clientX;
            }}
            onTouchCancel={() => {
                touchStart.current = null;
            }}
            onTouchEnd={event => {
                if (touchStart.current === null) return;

                const distance =
                    touchStart.current -
                    event.changedTouches[0].clientX;

                if (Math.abs(distance) > 60) {
                    move(distance > 0 ? 1 : -1);
                }

                touchStart.current = null;
            }}
        >
            <div
                key={active}
                className="public-hero public-hero-slide"
                role="group"
                aria-roledescription="slide"
                aria-label={`${active + 1} of ${slides.length}`}
            >
                <div className="public-hero-copy">
                    <h1>
                        {slide.title}{' '}
                        <span>{slide.highlight}</span>
                    </h1>

                    <p>{slide.description}</p>
                    <strong>{slide.tagline}</strong>

                    <div className="public-cta">
                        <button
                            type="button"
                            className="public-primary"
                            onClick={() => onRegister()}
                        >
                            Open an Account
                        </button>

                        <a
                            className="public-secondary"
                            href={slide.destination}
                        >
                            {slide.action}
                        </a>
                    </div>
                </div>

                <img
                    className={
                        'public-hero-image' +
                        (active === 0 ? ' public-hero-signature' : '')
                    }
                    src={slide.image}
                    alt={slide.alt}
                    fetchPriority={active === 0 ? 'high' : 'auto'}
                />
            </div>

            <div className="public-hero-controls public-hero-controls-compact">
                <button
                    type="button"
                    className="public-hero-arrow"
                    aria-label="Previous banner"
                    onClick={() => move(-1)}
                >
                    <ChevronLeft size={22} />
                </button>

                <div
                    className="public-hero-dots"
                    role="group"
                    aria-label="Choose promotional banner"
                >
                    {slides.map((item, index) => (
                        <button
                            key={item.title}
                            type="button"
                            className={
                                'public-hero-dot' +
                                (index === active
                                    ? ' active'
                                    : '')
                            }
                            aria-label={
                                `Show banner ${index + 1}: ${item.title}`
                            }
                            aria-current={
                                index === active
                                    ? 'true'
                                    : undefined
                            }
                            onClick={() => setActive(index)}
                        />
                    ))}
                </div>

                <button
                    type="button"
                    className="public-hero-arrow"
                    aria-label="Next banner"
                    onClick={() => move(1)}
                >
                    <ChevronRight size={22} />
                </button>

                {!reducedMotion && (
                    <button
                        type="button"
                        className="public-hero-arrow"
                        aria-label={
                            paused
                                ? 'Resume banner rotation'
                                : 'Pause banner rotation'
                        }
                        onClick={() => setPaused(value => !value)}
                    >
                        {paused
                            ? <Play size={18} />
                            : <Pause size={18} />}
                    </button>
                )}
            </div>
        </section>
    );
}
