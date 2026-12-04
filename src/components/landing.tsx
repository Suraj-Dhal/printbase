import { Link } from '@tanstack/react-router'
import { ArrowRight, Check, FileText, Printer, QrCode, ShieldCheck, Sparkles, UploadCloud } from 'lucide-react'

export function HomeLanding() {
  return <main className="home-page">
    <header className="home-nav">
      <Link className="home-brand" to="/" search={{}} aria-label="Printbase home"><span className="brand-mark"><Printer size={17}/></span><span>printbase</span></Link>
      <nav><a href="#how-it-works">How it works</a><a href="#for-shops">For print shops</a><Link className="home-login" to="/login">Team sign in <ArrowRight size={14}/></Link></nav>
    </header>

    <section className="home-hero">
      <div className="home-copy">
        <div className="home-kicker"><span/> MADE FOR INDIA’S PRINT SHOPS</div>
        <h1>From file to<br/><em>finished print.</em><br/>Without the back and forth.</h1>
        <p>Give customers one simple way to send print jobs. Keep every file, setting, estimate and order together in your shop workspace.</p>
        <div className="home-actions"><a className="button button-primary" href="mailto:hello@printbase.in?subject=Printbase%20shop%20pilot">Talk to us about a pilot <ArrowRight size={16}/></a><a className="home-text-link" href="#how-it-works">See how it works <span>↓</span></a></div>
        <div className="home-proof"><span><Check size={13}/> No customer account</span><span><Check size={13}/> Shop controlled pricing</span><span><Check size={13}/> Private file handling</span></div>
      </div>
      <div className="home-visual" aria-label="Preview of a shop print order">
        <div className="visual-glow"/>
        <div className="visual-shop"><div className="visual-shop-head"><div className="visual-mark">P</div><div><strong>Paper & Press</strong><small>PRINT ORDER</small></div><span className="visual-live"><i/> OPEN</span></div>
          <div className="visual-file"><span className="visual-file-icon"><FileText size={17}/></span><div><strong>project-notes.pdf</strong><small>12 pages · 1 copy</small></div><b>Ready</b></div>
          <div className="visual-setting"><span>Print settings</span><div><i>Black & white</i><i>Double-sided</i><i>A4 paper</i></div></div>
          <div className="visual-total"><span>Estimated total</span><strong>₹24.00</strong></div>
          <button className="visual-send">Send to shop <ArrowRight size={14}/></button>
        </div>
        <div className="visual-float visual-qr"><QrCode size={19}/><span><strong>One QR per shop</strong><small>Always the right counter</small></span></div>
        <div className="visual-float visual-upload"><UploadCloud size={17}/><span><strong>Order received</strong><small>Files stay private</small></span><Check size={15}/></div>
        <div className="visual-caption"><Sparkles size={13}/> A calmer counter, one order at a time</div>
      </div>
    </section>

    <section className="home-strip"><div><strong>01</strong><span>One QR code<br/>for each shop</span></div><div><strong>02</strong><span>Customers set up<br/>each document</span></div><div><strong>03</strong><span>Your team reviews<br/>before printing</span></div><div><strong>04</strong><span>Orders, payments<br/>and analytics together</span></div></section>

    <section className="home-section" id="how-it-works"><div className="home-section-intro"><div className="home-kicker">SIMPLE FOR BOTH SIDES</div><h2>Less chasing.<br/>More printing.</h2><p>Customers scan the shop QR code, set their print preferences and submit. Your team receives an organized job with an estimate that follows your pricing.</p></div>
      <div className="home-steps"><article><span>01</span><QrCode size={21}/><h3>Give every shop its own QR</h3><p>Put a shop-specific QR at the counter. Customers open the right storefront without installing anything.</p></article><article><span>02</span><UploadCloud size={21}/><h3>Collect complete print jobs</h3><p>Customers upload multiple files and choose paper, colour, sides, copies and pages per sheet.</p></article><article><span>03</span><ShieldCheck size={21}/><h3>Review, print and record</h3><p>Shopkeepers review orders, confirm the amount, record cash or UPI and keep a searchable history.</p></article></div>
    </section>

    <section className="home-cta" id="for-shops"><div><div className="home-kicker">A BETTER WAY TO RUN THE COUNTER</div><h2>Built around how print shops work.</h2><p>Start with one shop, learn from real orders, and grow with clear records and practical analytics.</p></div><a className="button button-light" href="mailto:hello@printbase.in?subject=Printbase%20shop%20pilot">Join the pilot <ArrowRight size={16}/></a></section>
    <footer className="home-footer"><a className="home-brand" href="/"><span className="brand-mark"><Printer size={15}/></span><span>printbase</span></a><span>Print work, in better order.</span><a href="mailto:hello@printbase.in">hello@printbase.in</a><small>© 2026 Printbase</small></footer>
  </main>
}
