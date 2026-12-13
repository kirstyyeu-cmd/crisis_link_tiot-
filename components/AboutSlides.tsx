"use client";
import { useState, useEffect, type TouchEvent } from 'react';
import { ChevronLeft, ChevronRight, Info, Camera, Search, Truck, CheckCircle } from 'lucide-react';

const TOTAL = 2;

const steps = [
  { icon: Camera, title: 'Report', text: 'Take photos, mark the place on the map and choose the damage level. With a weak signal, your report is saved on your phone and sent when you reconnect.' },
  { icon: Search, title: 'Review', text: 'The Operations Center checks your report and sends it to the right responding organisation.' },
  { icon: Truck, title: 'Respond', text: 'The organisation accepts the task and takes action on the ground.' },
  { icon: CheckCircle, title: 'Resolved', text: 'The issue is closed. Create an account to get an alert at every step.' },
];

export default function AboutSlides() {
  const [index, setIndex] = useState(0);
  const [auto, setAuto] = useState(true);
  const [touchStart, setTouchStart] = useState<number | null>(null);

  // Moves on by itself until the visitor uses the controls
  useEffect(() => {
    if (!auto) return;
    const timer = setInterval(() => setIndex((i) => (i + 1) % TOTAL), 9000);
    return () => clearInterval(timer);
  }, [auto]);

  function go(next: number) {
    setAuto(false);
    setIndex((next + TOTAL) % TOTAL);
  }

  function onTouchEnd(e: TouchEvent<HTMLDivElement>) {
    if (touchStart === null) return;
    const delta = e.changedTouches[0].clientX - touchStart;
    if (Math.abs(delta) > 40) go(index + (delta < 0 ? 1 : -1));
    setTouchStart(null);
  }

  const slideClass = (i: number) =>
    `col-start-1 row-start-1 transition-opacity duration-500 ${
      index === i ? 'opacity-100' : 'opacity-0 pointer-events-none'
    }`;

  return (
    <section
      aria-roledescription="carousel"
      aria-label="About Crisis Link"
      className="w-full rounded-2xl border border-white/20 bg-white/10 backdrop-blur-sm text-left overflow-hidden"
    >
      <div
        className="grid p-5 pb-3"
        onTouchStart={(e) => setTouchStart(e.touches[0].clientX)}
        onTouchEnd={onTouchEnd}
      >
        {/* Slide 1: what it is for */}
        <div className={slideClass(0)} aria-hidden={index !== 0}>
          <div className="w-11 h-11 rounded-full bg-orange-600 flex items-center justify-center mb-3">
            <Info className="w-6 h-6 text-white" />
          </div>
          <h3 className="text-white font-black uppercase text-base tracking-tight">What is Crisis Link?</h3>
          <p className="text-blue-100 text-sm leading-relaxed mt-2">
            A way for communities in Zimbabwe to report damage, broken infrastructure and urgent needs, and for the
            right responders to act on them.
          </p>
          <ul className="mt-3 space-y-1.5 text-sm text-blue-100">
            <li className="flex gap-2"><span className="text-orange-400 font-black">•</span>Report from your phone, with photos and location.</li>
            <li className="flex gap-2"><span className="text-orange-400 font-black">•</span>Fire, power, water, health and other responders are matched to the problem.</li>
            <li className="flex gap-2"><span className="text-orange-400 font-black">•</span>Every step is recorded until the issue is resolved.</li>
          </ul>
        </div>

        {/* Slide 2: how it works */}
        <div className={slideClass(1)} aria-hidden={index !== 1}>
          <h3 className="text-white font-black uppercase text-base tracking-tight">How it works</h3>
          <ol className="mt-3 space-y-3">
            {steps.map((step, i) => (
              <li key={step.title} className="flex gap-3">
                <span className="w-9 h-9 flex-shrink-0 rounded-full bg-orange-600 flex items-center justify-center">
                  <step.icon className="w-4 h-4 text-white" />
                </span>
                <div>
                  <p className="text-white font-black text-sm">{i + 1}. {step.title}</p>
                  <p className="text-blue-100 text-xs leading-relaxed mt-0.5">{step.text}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </div>

      {/* Controls */}
      <div className="flex items-center justify-between px-3 pb-3">
        <button
          type="button"
          onClick={() => go(index - 1)}
          aria-label="Previous slide"
          className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 border border-white/20 text-white flex items-center justify-center transition-colors"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>
        <div className="flex gap-1.5">
          {Array.from({ length: TOTAL }).map((_, i) => (
            <button
              key={i}
              type="button"
              onClick={() => go(i)}
              aria-label={`Go to slide ${i + 1}`}
              className={`h-1.5 rounded-full transition-all ${index === i ? 'w-6 bg-orange-500' : 'w-1.5 bg-white/40'}`}
            />
          ))}
        </div>
        <button
          type="button"
          onClick={() => go(index + 1)}
          aria-label="Next slide"
          className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 border border-white/20 text-white flex items-center justify-center transition-colors"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>
    </section>
  );
}