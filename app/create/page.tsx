import CreateToken from "../components/CreateToken";

export const metadata = {
  title: "Create a token",
  description: "Launch a token on KuboFun through the Starknet Mainnet factory.",
};

export default function CreatePage() {
  return (
    <main className="min-h-screen w-full bg-[#07111F]">
      <CreateToken pageMode />
    </main>
  );
}
