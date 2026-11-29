import { FamousGraves } from "@/components/FamousGraves";
import { SearchForm } from "@/components/SearchForm";

export default function Home() {
  return (
    <section className="flex flex-col items-start py-12 sm:py-20">
      <h1 className="max-w-3xl text-4xl text-bone sm:text-5xl">The web forgets. Revenant remembers.</h1>
      <p className="mt-6 max-w-2xl text-lg text-mist">
        Paste a dead website address. Revenant checks whether it still lives, finds its remains in the Internet
        Archive, and shows when it was born, when it died, and its prime.
      </p>
      <SearchForm />
      <FamousGraves />
    </section>
  );
}
