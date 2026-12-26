import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import { Button } from "@/components/ui/button";
import { fadeUp, staggerContainer } from "@/lib/motion";

export default function NotFoundPage() {
  return (
    <motion.div
      variants={staggerContainer}
      initial="hidden"
      animate="show"
      className="relative flex flex-col items-center justify-center overflow-hidden rounded-2xl border border-white/[0.08] bg-[radial-gradient(ellipse_50%_60%_at_50%_0%,hsl(43_55%_47%/0.08),transparent)] py-24"
    >
      <motion.h1 variants={fadeUp} className="text-gold-gradient text-7xl font-black tracking-wide">404</motion.h1>
      <motion.p variants={fadeUp} className="mt-4 text-lg text-muted-foreground">页面不存在</motion.p>
      <motion.div variants={fadeUp} className="mt-8">
        <Button asChild><Link to="/">返回首页</Link></Button>
      </motion.div>
    </motion.div>
  );
}
