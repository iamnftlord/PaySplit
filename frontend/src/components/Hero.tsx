import { StoreButtons } from "./StoreButtons";

export function Hero() {
  return (
    <main className="relative z-10 flex flex-1 items-start px-4 pt-10 pb-6 sm:px-8 sm:pt-14 sm:pb-8 lg:items-center lg:px-[clamp(20px,3.94vw,95px)] lg:pt-0 lg:pb-[clamp(24px,4vh,60px)]">
      <div className="max-w-full">
        <h1 className="m-0 text-[#FFFFFF] font-medium text-[36px] leading-[0.98] tracking-[-0.03em] sm:text-[52px] sm:leading-[0.94] md:text-[64px] md:leading-[0.92] lg:text-[clamp(55px,5.39vw,130px)] lg:leading-[0.9]">
          <span className="block">We automate</span>
          <span className="block">salary partitions</span>
          <span className="block">that ignite</span>
          <span className="block">financial clarity.</span>
        </h1>
        <StoreButtons />
      </div>
    </main>
  );
}
