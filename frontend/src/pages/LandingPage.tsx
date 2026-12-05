import { Hero } from "../components/Hero";
import { LaptopImage } from "../components/LaptopImage";
import { Navbar } from "../components/Navbar";

export function LandingPage() {
  return (
    <div
      className="relative flex min-h-screen w-full flex-col overflow-x-hidden font-sans text-[#FFFFFF] lg:h-screen lg:overflow-hidden"
      style={{
        background: "linear-gradient(to bottom left, #040404 35%, #0d283a 100%)",
      }}
    >
      <div className="relative z-20">
        <Navbar />
      </div>
      <Hero />
      <LaptopImage />
    </div>
  );
}
