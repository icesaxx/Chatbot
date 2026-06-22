import { useState } from "react";
import { FiArrowRight, FiMenu, FiMessageCircle, FiX } from "react-icons/fi";
import { NavLink } from "react-router-dom";

const navItems = [
  { label: "Features", href: "#features" },
  { label: "Use cases", href: "#use-cases" },
  { label: "Pricing", href: "#pricing" },
  { label: "Support", href: "#support" },
];

const Navbar = () => {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <header className="sticky top-0 z-50 border-b border-[#173b7a]/10 bg-white/95 backdrop-blur-xl">
      <nav
        className="mx-auto flex h-20 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8"
        aria-label="Main navigation"
      >
        <NavLink
          to="/"
          className="flex items-center gap-3 rounded-full focus:outline-none focus:ring-2 focus:ring-[#173b7a] focus:ring-offset-4"
          onClick={() => setIsOpen(false)}
        >
          <span className="grid size-11 place-items-center rounded-2xl bg-[#173b7a] text-white shadow-sm shadow-[#173b7a]/25">
            <FiMessageCircle className="size-5" aria-hidden="true" />
          </span>
          <span className="flex flex-col leading-tight">
            <span className="text-base font-bold text-slate-950">IRD Chatbot</span>
            <span className="text-xs font-medium text-slate-500">Internal Revenue Department</span>
          </span>
        </NavLink>

        <div className="hidden items-center gap-1 rounded-full border border-slate-200 bg-slate-50 p-1 lg:flex">
          <NavLink
            to="/"
            className={({ isActive }) =>
              `rounded-full px-4 py-2 text-sm font-semibold transition ${
                isActive
                  ? "bg-white text-slate-950 shadow-sm"
                  : "text-slate-600 hover:text-slate-950"
              }`
            }
          >
            Home
          </NavLink>

          {navItems.map((item) => (
            <a
              key={item.href}
              href={item.href}
              className="rounded-full px-4 py-2 text-sm font-semibold text-slate-600 transition hover:bg-white hover:text-slate-950"
            >
              {item.label}
            </a>
          ))}
        </div>

        <div className="hidden items-center gap-3 lg:flex">
          <a
            href="#support"
            className="rounded-full px-4 py-2 text-sm font-semibold text-slate-600 transition hover:text-slate-950"
          >
            Contact
          </a>
          <a
            href="#demo"
            className="inline-flex items-center gap-2 rounded-full bg-[#173b7a] px-5 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-[#102d62] focus:outline-none focus:ring-2 focus:ring-[#173b7a] focus:ring-offset-4"
          >
            Book demo
            <FiArrowRight className="size-4" aria-hidden="true" />
          </a>
        </div>

        <button
          type="button"
          className="grid size-11 place-items-center rounded-full border border-slate-200 text-slate-700 transition hover:border-slate-300 hover:bg-slate-50 lg:hidden"
          onClick={() => setIsOpen((current) => !current)}
          aria-label={isOpen ? "Close navigation menu" : "Open navigation menu"}
          aria-expanded={isOpen}
        >
          {isOpen ? <FiX className="size-5" /> : <FiMenu className="size-5" />}
        </button>
      </nav>

      {isOpen && (
        <div className="border-t border-slate-200 bg-white px-4 pb-5 pt-3 shadow-xl shadow-slate-950/5 lg:hidden">
          <div className="mx-auto flex max-w-7xl flex-col gap-2">
            <NavLink
              to="/"
              className="rounded-2xl bg-slate-50 px-4 py-3 text-sm font-bold text-slate-950"
              onClick={() => setIsOpen(false)}
            >
              Home
            </NavLink>

            {navItems.map((item) => (
              <a
                key={item.href}
                href={item.href}
                className="rounded-2xl px-4 py-3 text-sm font-semibold text-slate-600 transition hover:bg-slate-50 hover:text-slate-950"
                onClick={() => setIsOpen(false)}
              >
                {item.label}
              </a>
            ))}

            <div className="mt-3 grid grid-cols-2 gap-3 border-t border-slate-200 pt-4">
              <a
                href="#support"
                className="rounded-full border border-slate-200 px-4 py-3 text-center text-sm font-bold text-slate-700"
                onClick={() => setIsOpen(false)}
              >
                Contact
              </a>
              <a
                href="#demo"
                className="inline-flex items-center justify-center gap-2 rounded-full bg-[#173b7a] px-4 py-3 text-sm font-bold text-white"
                onClick={() => setIsOpen(false)}
              >
                Book demo
                <FiArrowRight className="size-4" aria-hidden="true" />
              </a>
            </div>
          </div>
        </div>
      )}
    </header>
  );
};

export default Navbar;
                                                                                                                                                                                                                         
