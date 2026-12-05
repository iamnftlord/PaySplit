import appStoreBadge from "../assets/App Store.svg";
import googlePlayBadge from "../assets/Google Play.svg";

export function StoreButtons() {
  return (
    <div className="mt-6 flex flex-wrap items-center gap-2.5 sm:mt-8 sm:gap-3.5 lg:mt-[clamp(20px,1.8vw,44px)] lg:gap-[clamp(10px,0.62vw,15px)]">
      <a
        href="#download-app-store"
        aria-label="Download on the App Store"
        className="inline-block rounded-2xl hover:brightness-125 transition-all lg:rounded-[clamp(14px,1.25vw,30px)]"
      >
        <img
          src={appStoreBadge}
          alt="Download on the App Store"
          className="block h-[44px] w-auto select-none sm:h-[54px] md:h-[60px] lg:h-[clamp(48px,4.5vw,108px)]"
        />
      </a>

      <a
        href="#download-google-play"
        aria-label="Download on Google play"
        className="inline-block rounded-2xl hover:brightness-125 transition-all lg:rounded-[clamp(14px,1.25vw,30px)]"
      >
        <img
          src={googlePlayBadge}
          alt="Download on the Google play"
          className="block h-[44px] w-auto select-none sm:h-[54px] md:h-[60px] lg:h-[clamp(48px,4.5vw,108px)]"
        />
      </a>
    </div>
  );
}
