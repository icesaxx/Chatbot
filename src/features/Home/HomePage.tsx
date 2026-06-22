import { FiArrowRight, FiCheckCircle, FiMessageSquare, FiShield } from "react-icons/fi";
import ChatbotPopup from "../../components/ChatbotPopup";

const features = [
  "Instant answers for common questions",
  "Lead capture before your team joins",
  "Clean handoff with conversation context",
];

const HomePage = () => {
  return (
    <main className="min-h-screen bg-white">
      <section className="relative overflow-hidden bg-[#f5f8fd]">
        <div className="mx-auto grid max-w-7xl gap-12 px-4 py-16 sm:px-6 lg:grid-cols-[1.05fr_0.95fr] lg:px-8 lg:py-24">
          <div className="flex flex-col justify-center">
            <div className="mb-6 inline-flex w-fit items-center gap-2 rounded-full border border-[#c8d8ef] bg-white px-4 py-2 text-sm font-bold text-[#173b7a]">
              <FiMessageSquare className="size-4" aria-hidden="true" />
              IRD taxpayer assistance
            </div>

            <h1 className="max-w-3xl text-4xl font-black leading-tight text-slate-950 sm:text-5xl lg:text-6xl">
              Get clear answers for IRD services and tax information.
            </h1>
            <p className="mt-6 max-w-2xl text-lg leading-8 text-slate-600">
              IRD Chatbot helps visitors understand tax registration, filing, payment, and
              common department information in a simple chat experience.
            </p>

            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <a
                href="#demo"
                className="inline-flex items-center justify-center gap-2 rounded-full bg-[#173b7a] px-6 py-4 text-sm font-bold text-white shadow-sm transition hover:bg-[#102d62]"
              >
                Start chat
                <FiArrowRight className="size-4" aria-hidden="true" />
              </a>
              <a
                href="#features"
                className="inline-flex items-center justify-center rounded-full border border-slate-200 bg-white px-6 py-4 text-sm font-bold text-slate-700 transition hover:border-slate-300 hover:text-slate-950"
              >
                Explore features
              </a>
            </div>

            <div className="mt-10 grid gap-3 sm:grid-cols-3">
              {features.map((feature) => (
                <div key={feature} className="flex items-start gap-3 text-sm font-semibold text-slate-600">
                  <FiCheckCircle className="mt-0.5 size-5 shrink-0 text-[#173b7a]" aria-hidden="true" />
                  <span>{feature}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-center lg:justify-end">
            <div className="w-full max-w-md rounded-[32px] border border-slate-200 bg-white p-5 shadow-2xl shadow-slate-950/10">
              <div className="rounded-[24px] bg-[#173b7a] p-5 text-white">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-bold text-[#ffd43b]">IRD assistant</p>
                    <h2 className="mt-1 text-2xl font-black">Ready to help</h2>
                  </div>
                  <span className="grid size-12 place-items-center rounded-2xl bg-white/10">
                    <FiShield className="size-6" aria-hidden="true" />
                  </span>
                </div>
                <div className="mt-6 space-y-3">
                  <div className="rounded-2xl bg-white/10 p-4">
                    <p className="text-sm font-bold">Tax service guidance</p>
                    <div className="mt-3 h-2 rounded-full bg-white/10">
                      <div className="h-2 w-4/5 rounded-full bg-[#ffd43b]" />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="rounded-2xl bg-white/10 p-4">
                      <p className="text-2xl font-black">24/7</p>
                      <p className="mt-1 text-xs font-semibold text-slate-300">Information access</p>
                    </div>
                    <div className="rounded-2xl bg-white/10 p-4">
                      <p className="text-2xl font-black">IRD</p>
                      <p className="mt-1 text-xs font-semibold text-slate-300">Official support</p>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section id="features" className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
        <div className="grid gap-5 md:grid-cols-3">
          {["Registration", "Filing", "Payment"].map((title) => (
            <article key={title} className="rounded-3xl border border-slate-200 p-6">
              <h2 className="text-xl font-black text-slate-950">{title}</h2>
              <p className="mt-3 leading-7 text-slate-600">
                Give visitors clear next steps for common Internal Revenue Department services
                and information.
              </p>
            </article>
          ))}
        </div>
      </section>

      <ChatbotPopup />
    </main>
  );
};

export default HomePage;
