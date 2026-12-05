import laptopMockup from "../assets/laptop.png";

export function LaptopImage() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none relative z-0 mt-auto flex w-full justify-end overflow-hidden select-none lg:absolute lg:inset-x-0 lg:bottom-[-3.5vw] lg:mt-0 lg:overflow-visible"
    >
      <img
        src={laptopMockup}
        alt="PaySplit dashboard preview on a laptop"
        className="h-auto w-full max-w-none translate-x-[4%] object-contain sm:w-[90%] md:w-[82%] md:max-w-[780px] md:translate-x-[2%] lg:w-[68vw] lg:max-w-[68vw] lg:translate-x-0"
      />
    </div>
  );
}
