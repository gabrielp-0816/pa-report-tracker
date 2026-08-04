import { useState, useEffect, useMemo, useRef } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import {
  Upload,
  FileText,
  Printer,
  Download,
  Save,
  X,
  Loader2,
  Sparkles,
} from "lucide-react";

// Types
export type COCData = {
  facultyName: string;
  department: string;
  currentOffice: string;
  activityRole: string;
  eventTitle: string;
  hostLocation: string;
  inclusiveDates: string;
  issuanceDate: string;
  signatoryName: string;
  signatoryTitle: string;
};

interface CocGeneratorModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  activity?: {
    id: string;
    faculty_name: string;
    position: string | null;
    task_rendered: string | null;
    institution: string | null;
    date_activity: string | null;
    coc_urls?: string[] | null;
  } | null;
  onSuccess?: () => void;
}

// Format the ordinal day: 1st, 2nd, 3rd, 4th...
const getOrdinal = (n: number) => {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return s[(v - 20) % 10] || s[v] || s[0];
};

// Format date to: "11th day of August 2025"
const formatIssuanceDate = (date: Date) => {
  const d = date.getDate();
  const month = date.toLocaleString("default", { month: "long" });
  const year = date.getFullYear();
  return `${d}${getOrdinal(d)} day of ${month} ${year}`;
};

// Heuristic parsing helper
const parsePARText = (text: string) => {
  const extracted: Partial<COCData> = {};

  // Normalize spaces
  const cleanText = text.replace(/\s+/g, " ");

  // 1. Faculty Name parsing
  const facultyRegexes = [
    /(?:Name of Faculty|Faculty Name|Submitted by|Reported by|Presenter|Speaker):\s*([A-Za-z.\s]+)/i,
    /(?:Assoc\.\s*Prof\.|Assistant\s*Professor|Dr\.|Prof\.|Professor|Mr\.|Ms\.|Mrs\.)\s+([A-Z][a-zA-Z.\s]+)/,
  ];
  for (const r of facultyRegexes) {
    const m = text.match(r);
    if (m && m[1]) {
      extracted.facultyName = m[1].trim();
      break;
    }
  }

  // 2. Department / College
  const deptRegexes = [
    /(?:Department|College|Unit|Office|School):\s*([A-Za-z\s]+)/i,
    /(College of [A-Za-z\s]+)/i,
    /(Department of [A-Za-z\s]+)/i,
  ];
  for (const r of deptRegexes) {
    const m = text.match(r);
    if (m && m[1]) {
      extracted.department = m[1].trim();
      break;
    }
  }

  // 3. Current Office / Role
  const officeRegexes = [
    /(?:Office\/Role|Designation|Current Office):\s*([A-Za-z\s]+)/i,
    /(Managing Editor|Director|Dean|Chairperson|Head) of\s+([A-Za-z\s]+)/i,
  ];
  for (const r of officeRegexes) {
    const m = text.match(r);
    if (m && m[0]) {
      extracted.currentOffice = m[0].trim();
      break;
    }
  }

  // 4. Activity Role
  const roleRegexes = [
    /(?:Activity Role|Role in Activity|Task Rendered|Served as):\s*([A-Za-z\s]+)/i,
    /(Resource Speaker|Speaker|Facilitator|Moderator|Presenter|Panelist|Participant|Organizer)/i,
  ];
  for (const r of roleRegexes) {
    const m = text.match(r);
    if (m && m[1]) {
      extracted.activityRole = m[1].trim();
      break;
    }
  }

  // 5. Event Title
  const eventRegexes = [
    /(?:Event Title|Activity Title|Title of Activity|Title of Event|Seminar Title|Webinar Title):\s*([A-Za-z0-9\s,:-]+)/i,
    /for the(?: conduct of)?\s+([A-Z][a-zA-Z0-9\s,:-]+(?:Training|Workshop|Seminar|Webinar|Conference|Symposium))/
  ];
  for (const r of eventRegexes) {
    const m = text.match(r);
    if (m && m[1]) {
      extracted.eventTitle = m[1].trim();
      break;
    }
  }

  // 6. Host / Location
  const locationRegexes = [
    /(?:Host|Location|Venue|Held at):\s*([A-Za-z0-9\s,.-]+)/i,
    /held at\s+([A-Z][a-zA-Z\s,.-]+(?:University|College|Hotel|Center|Hall|Campus))/
  ];
  for (const r of locationRegexes) {
    const m = text.match(r);
    if (m && m[1]) {
      extracted.hostLocation = m[1].trim();
      break;
    }
  }

  // 7. Inclusive Dates
  const dateRegexes = [
    /(?:Inclusive Dates|Dates|Date of Activity|Date):\s*([A-Za-z0-9\s,-]+)/i,
    /(?:on|held last)\s+([A-Z][a-z]+\s+\d{1,2}(?:\s*to\s*\d{1,2})?,\s*\d{4})/i,
    /([A-Z][a-z]+\s+\d{1,2}(?:-\d{1,2})?,\s*\d{4})/
  ];
  for (const r of dateRegexes) {
    const m = text.match(r);
    if (m && m[1]) {
      extracted.inclusiveDates = m[1].trim();
      break;
    }
  }

  return extracted;
};

// Dynamic library loading helpers
const loadPdfJs = (): Promise<any> => {
  return new Promise((resolve, reject) => {
    if ((window as any).pdfjsLib) {
      resolve((window as any).pdfjsLib);
      return;
    }
    const script = document.createElement("script");
    script.src = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.4.120/pdf.min.js";
    script.onload = () => {
      const pdfjsLib = (window as any).pdfjsLib;
      pdfjsLib.GlobalWorkerOptions.workerSrc =
        "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.4.120/pdf.worker.min.js";
      resolve(pdfjsLib);
    };
    script.onerror = reject;
    document.head.appendChild(script);
  });
};

const loadHtml2Pdf = (): Promise<any> => {
  return new Promise((resolve, reject) => {
    if ((window as any).html2pdf) {
      resolve((window as any).html2pdf);
      return;
    }
    const script = document.createElement("script");
    script.src = "https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js";
    script.onload = () => {
      resolve((window as any).html2pdf);
    };
    script.onerror = reject;
    document.head.appendChild(script);
  });
};

// Helper to generate PDF/Blob inside a clean iframe to isolate from Tailwind v4's oklch variables
const generatePDFWithIframe = async (htmlContent: string, filename: string, outputType: 'save' | 'blob'): Promise<any> => {
  const html2pdf = await loadHtml2Pdf();

  // Create a hidden iframe
  const iframe = document.createElement("iframe");
  iframe.style.position = "absolute";
  iframe.style.width = "8.5in";
  iframe.style.height = "14in";
  iframe.style.left = "-9999px";
  iframe.style.top = "-9999px";
  iframe.style.border = "0";
  document.body.appendChild(iframe);

  const doc = iframe.contentDocument || iframe.contentWindow?.document;
  if (!doc) {
    document.body.removeChild(iframe);
    throw new Error("Could not access iframe document");
  }

  doc.open();
  doc.write(htmlContent);
  doc.close();

  // Wait for all images inside the iframe to load
  await new Promise<void>((resolve) => {
    const images = Array.from(doc.querySelectorAll("img"));
    if (images.length === 0) {
      resolve();
      return;
    }
    let loadedCount = 0;
    const checkResolve = () => {
      loadedCount++;
      if (loadedCount === images.length) {
        resolve();
      }
    };
    images.forEach((img) => {
      if (img.complete) {
        checkResolve();
      } else {
        img.onload = checkResolve;
        img.onerror = checkResolve;
      }
    });
  });

  const target = doc.querySelector(".certificate-container") as HTMLElement;
  if (!target) {
    document.body.removeChild(iframe);
    throw new Error("Could not find certificate container in iframe");
  }

  const opt = {
    margin: 0,
    filename: filename,
    image: { type: "jpeg", quality: 0.98 },
    html2canvas: { 
      scale: 3, 
      useCORS: true, 
      logging: false,
      // Force html2canvas to render within the iframe context
      window: iframe.contentWindow,
      document: iframe.contentDocument,
      scrollX: 0,
      scrollY: 0
    },
    jsPDF: { unit: "in", format: "legal", orientation: "portrait" },
  };

  try {
    const worker = html2pdf().from(target).set(opt);
    if (outputType === 'save') {
      await worker.save();
      return null;
    } else {
      const pdfBlob = await worker.output("blob");
      return pdfBlob;
    }
  } finally {
    document.body.removeChild(iframe);
  }
};

export function CocGeneratorModal({
  open,
  onOpenChange,
  activity,
  onSuccess,
}: CocGeneratorModalProps) {
  const qc = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const printIframeRef = useRef<HTMLIFrameElement>(null);

  // Signatory defaults matching the official Word document template
  const DEFAULT_SIGNATORY = "Dr. Rolan J. Malvar";
  const DEFAULT_SIGNATORY_TITLE = "Director";

  // Form State
  const [form, setForm] = useState<COCData>({
    facultyName: "",
    department: "",
    currentOffice: "",
    activityRole: "",
    eventTitle: "",
    hostLocation: "",
    inclusiveDates: "",
    issuanceDate: formatIssuanceDate(new Date()),
    signatoryName: DEFAULT_SIGNATORY,
    signatoryTitle: DEFAULT_SIGNATORY_TITLE,
  });

  const [isParsing, setIsParsing] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);

  // Query to automatically fetch department if faculty_name is set
  useEffect(() => {
    const fetchDepartment = async () => {
      if (!form.facultyName) return;
      try {
        const { data } = await supabase
          .from("faculty_contacts")
          .select("department")
          .eq("faculty_name", form.facultyName)
          .maybeSingle();

        if (data?.department) {
          setForm((prev) => ({
            ...prev,
            department: prev.department || data.department || "",
          }));
        }
      } catch (err) {
        console.error("Error fetching department:", err);
      }
    };

    fetchDepartment();
  }, [form.facultyName]);

  // Pre-fill fields if editing/viewing an existing activity
  useEffect(() => {
    if (activity) {
      setForm((prev) => ({
        ...prev,
        facultyName: activity.faculty_name || "",
        currentOffice: activity.position || prev.currentOffice || "",
        activityRole: activity.task_rendered || "",
        hostLocation: activity.institution || "",
        inclusiveDates: activity.date_activity || "",
        issuanceDate: formatIssuanceDate(new Date()),
      }));
    } else {
      // Clear or set back to defaults
      setForm({
        facultyName: "",
        department: "",
        currentOffice: "",
        activityRole: "",
        eventTitle: "",
        hostLocation: "",
        inclusiveDates: "",
        issuanceDate: formatIssuanceDate(new Date()),
        signatoryName: DEFAULT_SIGNATORY,
        signatoryTitle: DEFAULT_SIGNATORY_TITLE,
      });
    }
  }, [activity, open]);

  const updateField = (key: keyof COCData, value: string) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  // PDF & Image Parsing Logic
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    const file = files[0];
    const isPdf = file.type === "application/pdf";
    const isImage = file.type.startsWith("image/");

    if (!isPdf && !isImage) {
      toast.error("Please upload a PDF document or an image file.");
      return;
    }

    setIsParsing(true);
    toast.loading("Analyzing PAR document...", { id: "parser-toast" });

    try {
      if (isPdf) {
        const arrayBuffer = await file.arrayBuffer();
        const pdfjs = await loadPdfJs();
        const pdf = await pdfjs.getDocument({ data: arrayBuffer }).promise;
        let text = "";

        // Extract text from all pages
        for (let i = 1; i <= pdf.numPages; i++) {
          const page = await pdf.getPage(i);
          const content = await page.getTextContent();
          const pageText = content.items.map((item: any) => item.str).join(" ");
          text += pageText + "\n";
        }

        if (!text.trim()) {
          toast.warning(
            "This PDF seems to be a scanned image. We couldn't extract text automatically, but you can fill in the fields manually.",
            { id: "parser-toast" }
          );
        } else {
          // Parse fields using our regex helper
          const parsed = parsePARText(text);

          // Update form
          setForm((prev) => ({
            ...prev,
            facultyName: parsed.facultyName || prev.facultyName,
            department: parsed.department || prev.department,
            currentOffice: parsed.currentOffice || prev.currentOffice,
            activityRole: parsed.activityRole || prev.activityRole,
            eventTitle: parsed.eventTitle || prev.eventTitle,
            hostLocation: parsed.hostLocation || prev.hostLocation,
            inclusiveDates: parsed.inclusiveDates || prev.inclusiveDates,
          }));

          toast.success("Document analyzed successfully! Extracted metadata pre-filled below.", {
            id: "parser-toast",
          });
        }
      } else {
        // Fallback warning for images (since client-side OCR is heavy)
        toast.warning(
          "Automatic text extraction is not supported for images. Please verify/fill in the fields manually.",
          { id: "parser-toast" }
        );
      }
    } catch (err) {
      console.error("Error parsing file:", err);
      toast.error("Failed to parse file automatically. Please fill in details manually.", {
        id: "parser-toast",
      });
    } finally {
      setIsParsing(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  // Generate PDF Content HTML for Print/Download matching the EMO official document
  const renderCertificateHTML = () => {
    // Superscript helper for issuance date ordinals (e.g. 11th -> 11<sup>th</sup>)
    const formattedIssuanceDateHTML = form.issuanceDate
      ? form.issuanceDate.replace(/(\d+)(st|nd|rd|th)/, "$1<sup>$2</sup>")
      : "____________________";

    // Signatory layout: check if default signatory to render their high-res transparent signature image
    const isDefaultSignatory = 
      form.signatoryName.trim().replace(/\./g, "").toUpperCase() === "DR ROLAN J MALVAR" &&
      form.signatoryTitle.trim().toUpperCase() === "DIRECTOR";

    const signatoryHTML = isDefaultSignatory
      ? `<div style="margin-top: 15px; margin-right: 12mm; align-self: flex-end; text-align: center; min-width: 70mm; z-index: 10;">
           <img src="/signatory-malvar.png" alt="Dr. Rolan J. Malvar Signature" style="height: 28mm; object-fit: contain; margin: 0 auto; display: block;" />
         </div>`
      : `<div class="signatory-section" style="margin-top: 35px; margin-right: 12mm; align-self: flex-end; text-align: center; min-width: 70mm; position: relative; z-index: 10;">
           <div style="height: 18mm;"></div>
           <p class="signatory-name" style="font-family: 'Inter', sans-serif; font-size: 11.5pt; font-weight: bold; color: #000000; margin: 0 0 2px 0; text-transform: uppercase;">${form.signatoryName || "____________________"}</p>
           <p class="signatory-title" style="font-family: 'Inter', sans-serif; font-size: 10pt; font-style: italic; color: #444444; margin: 0; line-height: 1.3;">${form.signatoryTitle || "____________________"}</p>
         </div>`;

    return `
      <!DOCTYPE html>
      <html>
      <head>
        <title>Certificate of Compliance</title>
        <style>
          @page {
            size: 8.5in 14in;
            margin: 0;
          }
          body {
            margin: 0;
            padding: 0;
            background: #ffffff;
            font-family: 'Inter', system-ui, -apple-system, sans-serif;
            color: #000000;
            -webkit-print-color-adjust: exact;
          }
          .certificate-container {
            width: 8.5in;
            height: 14in;
            box-sizing: border-box;
            padding: 24mm 22mm;
            position: relative;
            background: #ffffff;
            display: flex;
            flex-direction: column;
            justify-content: space-between;
          }
          /* Custom double borders in Maroon and Gold matching the official layout */
          .certificate-border {
            position: absolute;
            top: 10mm;
            left: 10mm;
            right: 10mm;
            bottom: 10mm;
            border: 5px double #800000;
            outline: 2px solid #D4AF37;
            outline-offset: -8px;
            pointer-events: none;
          }
          .header {
            display: flex;
            justify-content: space-between;
            align-items: center;
            border-bottom: 1.5px solid #000000;
            padding-bottom: 6px;
            margin-bottom: 25px;
            position: relative;
            z-index: 10;
          }
          .header-left-group {
            display: flex;
            align-items: center;
          }
          .header-text {
            text-align: left;
            margin-left: 5mm;
            font-family: 'Times New Roman', Times, Georgia, serif;
            color: #000000;
          }
          .header-text .country {
            font-size: 8.5pt;
            font-weight: normal;
            color: #000000;
            letter-spacing: 0.5px;
            margin: 0;
            text-transform: uppercase;
          }
          .header-text .univ {
            font-size: 13pt;
            font-weight: bold;
            color: #000000;
            margin: 3px 0 2px 0;
          }
          .header-text .office {
            font-size: 8.5pt;
            font-weight: normal;
            color: #000000;
            margin: 0;
            text-transform: uppercase;
          }
          .header-text .suboffice {
            font-size: 12pt;
            font-weight: bold;
            color: #000000;
            letter-spacing: 0.5px;
            margin: 3px 0 0 0;
            text-transform: uppercase;
          }
          .title-section {
            text-align: center;
            margin: 50px 0 35px 0;
            position: relative;
            z-index: 10;
          }
          .title-section h1 {
            font-family: 'Inter', system-ui, sans-serif;
            font-size: 15pt;
            font-weight: bold;
            color: #000000;
            letter-spacing: 0.5px;
            margin: 0;
            text-decoration: underline;
            text-transform: uppercase;
          }
          .watermark {
            position: absolute;
            top: 50%;
            left: 50%;
            transform: translate(-50%, -50%);
            width: 90mm;
            height: 90mm;
            opacity: 0.04;
            z-index: 1;
            pointer-events: none;
          }
          .body-text {
            font-family: 'Inter', system-ui, sans-serif;
            font-size: 11pt;
            line-height: 1.8;
            text-align: justify;
            margin: 35px 8mm 25px 8mm;
            position: relative;
            z-index: 10;
            text-indent: 40px;
          }
          .highlight {
            font-weight: bold;
            text-decoration: underline;
          }
          .highlight-black {
            font-weight: bold;
          }
          .issuance-text {
            font-family: 'Inter', system-ui, sans-serif;
            font-size: 11pt;
            margin: 25px 8mm;
            position: relative;
            z-index: 10;
          }
          .signatory-name {
            font-family: 'Inter', sans-serif;
            font-size: 11.5pt;
            font-weight: bold;
            color: #000000;
            margin: 0 0 2px 0;
            text-transform: uppercase;
          }
          .signatory-title {
            font-size: 10pt;
            font-style: italic;
            color: #444444;
            margin: 0;
            line-height: 1.3;
          }
          .footer {
            display: flex;
            align-items: flex-end;
            justify-content: justify;
            border-top: 1px solid #e0e0e0;
            padding-top: 10px;
            margin-top: auto;
            position: relative;
            z-index: 10;
          }
          .footer-left {
            flex: 1;
            text-align: left;
          }
          .footer-text {
            font-size: 7.5pt;
            color: #666666;
            line-height: 1.4;
            margin: 0;
          }
          .footer-tagline {
            font-family: 'Times New Roman', Georgia, serif;
            font-size: 10pt;
            font-style: italic;
            font-weight: bold;
            color: #800000;
            letter-spacing: 0.5px;
            margin: 4px 0 0 0;
          }
        </style>
      </head>
      <body>
        <div class="certificate-container" id="coc-certificate-container">
          <div class="certificate-border"></div>
          
          <img class="watermark" src="/logo-pup.png" alt="PUP Watermark" />

          <div class="header">
            <div class="header-left-group">
              <img src="/logo-pup.png" alt="PUP Logo" style="height: 20mm; width: auto; object-fit: contain;" />
              <div class="header-text">
                <p class="country">Republic of the Philippines</p>
                <p class="univ">Polytechnic University of the Philippines</p>
                <p class="office">OFFICE OF THE VICE PRESIDENT FOR RESEARCH EXTENSION AND DEVELOPMENT</p>
                <p class="suboffice">EXTENSION MANAGEMENT OFFICE</p>
              </div>
            </div>
            <img src="/logo-bagong-pilipinas.png" alt="Bagong Pilipinas Logo" style="height: 20mm; width: auto; object-fit: contain;" />
          </div>

          <div class="title-section">
            <h1>CERTIFICATE OF COMPLIANCE</h1>
          </div>

          <div class="body-text">
            This is to certify that <span class="highlight">${form.facultyName || "____________________"}</span>,
            a faculty member of the <span class="highlight-black">${form.department || "____________________"}</span>
            and the <span class="highlight-black">${form.currentOffice || "____________________"}</span> of the Polytechnic University of the Philippines,
            served as a <span class="highlight-black">${form.activityRole || "____________________"}</span> during the
            <span class="highlight-black">${form.eventTitle || "____________________"}</span> held at
            <span class="highlight-black">${form.hostLocation || "____________________"}</span> from
            <span class="highlight-black">${form.inclusiveDates || "____________________"}</span>,
            as evidenced by the submission of the post-activity report, in compliance with Item VI &ndash; 6.2 of Executive Order No. 15, Series of 2025, otherwise known as the 2025 Implementing Guidelines for Technical Assistance and Advisory Services.
          </div>

          <div class="issuance-text">
            Issued on the <span class="highlight-black">${formattedIssuanceDateHTML}</span>
          </div>

          ${signatoryHTML}

          <div class="footer">
            <div class="footer-left">
              <p class="footer-text">
                PUP A. Mabini Campus, Anonas Street, Sta. Mesa, Manila 1016<br/>
                Trunk Line: 335-1787 or 335-1777<br/>
                Website: www.pup.edu.ph | Inquiries: https://bit.ly/PUPSINTA
              </p>
              <p class="footer-tagline">THE COUNTRY'S 1<sup>st</sup> POLYTECHNIC U</p>
            </div>
            
            <div style="z-index: 10; margin-bottom: 2px; shrink-0;">
              <img src="/footer-badges.jpg" alt="PUP Certifications and Rankings" style="height: 16mm; width: auto; object-fit: contain; display: block;" />
            </div>
          </div>
        </div>
      </body>
      </html>
    `;
  };

  // Action: Print (Native Browser Vector PDF)
  const handlePrint = () => {
    const iframe = printIframeRef.current;
    if (!iframe) return;

    const doc = iframe.contentDocument || iframe.contentWindow?.document;
    if (!doc) return;

    doc.open();
    doc.write(renderCertificateHTML());
    doc.close();

    // Small delay to ensure resources/SVGs are fully loaded inside the iframe
    setTimeout(() => {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    }, 300);
  };

  // Action: Download PDF using html2pdf inside clean iframe
  const handleDownload = async () => {
    try {
      setIsDownloading(true);
      const filename = `COC_${(form.facultyName || "Faculty").replace(/[^a-zA-Z0-9]/g, "_")}.pdf`;
      await generatePDFWithIframe(renderCertificateHTML(), filename, 'save');
      toast.success("PDF Downloaded successfully!");
    } catch (err) {
      console.error(err);
      toast.error("Failed to generate PDF download.");
    } finally {
      setIsDownloading(false);
    }
  };

  // Mutation: Save to Database & Link to Activity
  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!form.facultyName.trim()) throw new Error("Faculty Name is required");
      if (!activity?.id) throw new Error("No active activity context provided to save to.");

      setIsUploading(true);
      toast.loading("Generating and uploading Certificate of Compliance PDF...", {
        id: "save-toast",
      });

      // 1. Generate PDF Blob inside clean iframe
      const pdfBlob = await generatePDFWithIframe(
        renderCertificateHTML(),
        `COC_${activity.id}.pdf`,
        'blob'
      );

      // 2. Upload to Supabase Storage
      const fileName = `coc/${activity.id}-${Date.now()}.pdf`;
      const { error: uploadError } = await supabase.storage
        .from("scanned-reports")
        .upload(fileName, pdfBlob, {
          contentType: "application/pdf",
        });

      if (uploadError) throw uploadError;

      // 3. Get Public URL
      const { data: { publicUrl } } = supabase.storage
        .from("scanned-reports")
        .getPublicUrl(fileName);

      // 4. Update the activity record
      const existingCocUrls = activity.coc_urls ?? [];
      const updatedCocUrls = [...existingCocUrls, publicUrl];

      const { error: dbError } = await supabase
        .from("activities")
        .update({
          coc_urls: updatedCocUrls,
          coc_issued_at: new Date().toISOString(),
          with_coc: "YES",
          // Also sync fields back to activity if they changed
          faculty_name: form.facultyName,
          position: form.currentOffice || null,
          task_rendered: form.activityRole || null,
          institution: form.hostLocation || null,
          date_activity: form.inclusiveDates || null,
        })
        .eq("id", activity.id);

      if (dbError) throw dbError;
    },
    onSuccess: () => {
      toast.success("Certificate of Compliance generated, uploaded, and linked to activity!", {
        id: "save-toast",
      });
      qc.invalidateQueries({ queryKey: ["activities-list"] });
      qc.invalidateQueries({ queryKey: ["activities-all"] });
      if (onSuccess) onSuccess();
      onOpenChange(false);
    },
    onError: (err) => {
      console.error(err);
      toast.error(err instanceof Error ? err.message : "Failed to save Certificate.", {
        id: "save-toast",
      });
    },
    onSettled: () => {
      setIsUploading(false);
    },
  });

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-6xl w-full max-h-[92vh] flex flex-col p-0 overflow-hidden bg-card text-card-foreground border-border shadow-2xl rounded-2xl">
          {/* Header */}
          <DialogHeader className="border-b border-border bg-muted/40 px-6 py-4 flex flex-row items-center justify-between shrink-0 space-y-0">
            <div>
              <DialogTitle className="font-display text-xl font-bold flex items-center gap-2">
                <Sparkles className="h-5 w-5 text-primary" /> Certificate of Compliance (COC) Generator
              </DialogTitle>
              <DialogDescription className="text-xs text-muted-foreground mt-0.5">
                {activity
                  ? `Generating Compliance Certificate for Activity Entry #${activity.faculty_name}`
                  : "Upload a PAR report or type in details to generate a compliance certificate."}
              </DialogDescription>
            </div>
          </DialogHeader>

          {/* Double-Column Layout */}
          <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 overflow-hidden min-h-0">
            
            {/* Left Column: Form & Upload Controls */}
            <div className="col-span-1 lg:col-span-5 border-r border-border overflow-y-auto px-6 py-5 space-y-5">
              
              {/* File Upload Dropzone */}
              <div className="space-y-2">
                <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Upload PAR Document
                </Label>
                <div
                  onClick={() => fileInputRef.current?.click()}
                  className="group cursor-pointer rounded-xl border-2 border-dashed border-input hover:border-primary/50 hover:bg-muted/50 p-4 transition-all flex flex-col items-center justify-center text-center gap-2"
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".pdf,image/*"
                    onChange={handleFileUpload}
                    className="hidden"
                  />
                  {isParsing ? (
                    <>
                      <Loader2 className="h-8 w-8 text-primary animate-spin" />
                      <p className="text-xs font-medium">Extracting metadata from PDF...</p>
                    </>
                  ) : (
                    <>
                      <div className="h-10 w-10 rounded-full bg-secondary/80 group-hover:bg-primary/20 flex items-center justify-center text-muted-foreground group-hover:text-primary transition-all">
                        <Upload className="h-5 w-5" />
                      </div>
                      <div>
                        <p className="text-xs font-semibold">Drop PAR file here or click to upload</p>
                        <p className="text-[10px] text-muted-foreground mt-0.5">
                          PDF reports will be parsed automatically. Supports PDF and images (up to 5MB).
                        </p>
                      </div>
                    </>
                  )}
                </div>
              </div>

              {/* Verification Form */}
              <div className="space-y-4">
                <div className="flex items-center justify-between border-b border-border pb-1.5 shrink-0">
                  <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Certificate Details
                  </span>
                  {activity && (
                    <span className="text-[10px] bg-primary/20 text-foreground px-2 py-0.5 rounded-full font-medium">
                      Linked Mode
                    </span>
                  )}
                </div>

                <div className="space-y-3.5">
                  <div className="space-y-1.5">
                    <Label htmlFor="facultyName" className="text-xs font-medium">Faculty Name & Title</Label>
                    <Input
                      id="facultyName"
                      value={form.facultyName}
                      onChange={(e) => updateField("facultyName", e.target.value)}
                      placeholder="e.g. Assoc. Prof. Hazel DR Samala"
                      className="text-xs"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3.5">
                    <div className="space-y-1.5">
                      <Label htmlFor="department" className="text-xs font-medium">Department/College</Label>
                      <Input
                        id="department"
                        value={form.department}
                        onChange={(e) => updateField("department", e.target.value)}
                        placeholder="e.g. College of Education"
                        className="text-xs"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="currentOffice" className="text-xs font-medium">Current Office/Role</Label>
                      <Input
                        id="currentOffice"
                        value={form.currentOffice}
                        onChange={(e) => updateField("currentOffice", e.target.value)}
                        placeholder="e.g. Managing Editor of RPO"
                        className="text-xs"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3.5">
                    <div className="space-y-1.5">
                      <Label htmlFor="activityRole" className="text-xs font-medium">Activity Role</Label>
                      <Input
                        id="activityRole"
                        value={form.activityRole}
                        onChange={(e) => updateField("activityRole", e.target.value)}
                        placeholder="e.g. Resource Speaker"
                        className="text-xs"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="hostLocation" className="text-xs font-medium">Host / Location</Label>
                      <Input
                        id="hostLocation"
                        value={form.hostLocation}
                        onChange={(e) => updateField("hostLocation", e.target.value)}
                        placeholder="e.g. Bataan Peninsula State University"
                        className="text-xs"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="eventTitle" className="text-xs font-medium">Event / Activity Title</Label>
                    <Input
                      id="eventTitle"
                      value={form.eventTitle}
                      onChange={(e) => updateField("eventTitle", e.target.value)}
                      placeholder="e.g. Basic Research Ethics Training"
                      className="text-xs"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3.5">
                    <div className="space-y-1.5">
                      <Label htmlFor="inclusiveDates" className="text-xs font-medium">Inclusive Dates</Label>
                      <Input
                        id="inclusiveDates"
                        value={form.inclusiveDates}
                        onChange={(e) => updateField("inclusiveDates", e.target.value)}
                        placeholder="e.g. July 7 to 9, 2025"
                        className="text-xs"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="issuanceDate" className="text-xs font-medium">Issuance Date</Label>
                      <Input
                        id="issuanceDate"
                        value={form.issuanceDate}
                        onChange={(e) => updateField("issuanceDate", e.target.value)}
                        placeholder="e.g. 11th day of August 2025"
                        className="text-xs"
                      />
                    </div>
                  </div>

                  <div className="border-t border-border pt-3.5 space-y-3.5">
                    <div className="space-y-1.5">
                      <Label htmlFor="signatoryName" className="text-xs font-medium">Signatory Name</Label>
                      <Input
                        id="signatoryName"
                        value={form.signatoryName}
                        onChange={(e) => updateField("signatoryName", e.target.value)}
                        className="text-xs"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="signatoryTitle" className="text-xs font-medium">Signatory Title</Label>
                      <Input
                        id="signatoryTitle"
                        value={form.signatoryTitle}
                        onChange={(e) => updateField("signatoryTitle", e.target.value)}
                        className="text-xs"
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Right Column: Live Interactive A4 Document Preview */}
            <div className="col-span-1 lg:col-span-7 flex flex-col overflow-hidden bg-muted/30">
              
              {/* Toolbar */}
              <div className="flex items-center justify-between border-b border-border bg-card px-6 py-3.5 shrink-0">
                <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                  <FileText className="h-4 w-4" /> Real-time Live Preview (A4 Scale)
                </span>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={handlePrint}
                    className="h-8 text-xs flex items-center gap-1.5 border-border hover:bg-muted"
                  >
                    <Printer className="h-3.5 w-3.5" /> Print / Save PDF
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={isDownloading}
                    onClick={handleDownload}
                    className="h-8 text-xs flex items-center gap-1.5 border-border hover:bg-muted"
                  >
                    {isDownloading ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Download className="h-3.5 w-3.5" />
                    )}
                    Download PDF
                  </Button>
                </div>
              </div>

              {/* A4 Paper Frame Scrollable Wrapper */}
              <div className="flex-1 overflow-auto p-8 flex justify-center items-start">
                <div 
                  id="preview-pane"
                  className="w-[8.5in] min-w-[8.5in] h-[14in] bg-white text-black p-[24mm_22mm] relative flex flex-col justify-between shadow-2xl rounded-sm select-none border-box transform scale-[0.55] md:scale-[0.68] lg:scale-[0.52] xl:scale-[0.62] origin-top"
                  style={{
                    boxSizing: "border-box",
                    fontFamily: "'Inter', sans-serif"
                  }}
                >
                  {/* Decorative Border */}
                  <div className="absolute top-[10mm] left-[10mm] right-[10mm] bottom-[10mm] border-[5px] border-double border-[#800000] outline-[2px] outline-solid outline-[#D4AF37] outline-offset-[-8px] pointer-events-none"></div>
                  
                  {/* Background Watermark */}
                  <img
                    src="/logo-pup.png"
                    alt="PUP Logo Watermark"
                    className="absolute top-[50%] left-[50%] translate-x-[-50%] translate-y-[-50%] w-[90mm] h-[90mm] opacity-[0.04] pointer-events-none"
                  />

                  {/* Header Letterhead */}
                  <div className="flex justify-between items-center pb-1.5 mb-6 z-10 border-b-[1.5px] border-black">
                    <div className="flex items-center">
                      <img src="/logo-pup.png" alt="PUP Logo" className="h-[20mm] object-contain" />
                      <div className="text-left ml-[5mm] font-serif text-black">
                        <p className="text-[8.5pt] font-normal tracking-[0.5px] uppercase m-0">Republic of the Philippines</p>
                        <p className="text-[13pt] font-bold my-0.5 leading-tight">Polytechnic University of the Philippines</p>
                        <p className="text-[8.5pt] font-normal uppercase m-0">OFFICE OF THE VICE PRESIDENT FOR RESEARCH EXTENSION AND DEVELOPMENT</p>
                        <p className="text-[12pt] font-bold uppercase tracking-[0.5px] m-0 mt-0.5">EXTENSION MANAGEMENT OFFICE</p>
                      </div>
                    </div>
                    <img src="/logo-bagong-pilipinas.png" alt="Bagong Pilipinas Logo" className="h-[20mm] object-contain" />
                  </div>

                  {/* Document Title */}
                  <div className="text-center mt-10 mb-8 z-10">
                    <h1 className="font-sans text-[15pt] font-bold text-black tracking-[0.5px] m-0 underline uppercase">CERTIFICATE OF COMPLIANCE</h1>
                  </div>

                  {/* Body Content using dangerouslySetInnerHTML to render exact bolding and underlines */}
                  <div 
                    className="font-sans text-[11pt] leading-[1.8] text-justify mx-[8mm] mt-8 mb-6 z-10 indent-[40px]"
                    dangerouslySetInnerHTML={{
                      __html: `This is to certify that <span class="font-bold text-black underline">${form.facultyName || "____________________"}</span>,
                      a faculty member of the <span class="font-bold text-black">${form.department || "____________________"}</span>
                      and the <span class="font-bold text-black">${form.currentOffice || "____________________"}</span> of the Polytechnic University of the Philippines,
                      served as a <span class="font-bold text-black">${form.activityRole || "____________________"}</span> during the
                      <span class="font-bold text-black">${form.eventTitle || "____________________"}</span> held at
                      <span class="font-bold text-black">${form.hostLocation || "____________________"}</span> from
                      <span class="font-bold text-black">${form.inclusiveDates || "____________________"}</span>,
                      as evidenced by the submission of the post-activity report, in compliance with Item VI &ndash; 6.2 of Executive Order No. 15, Series of 2025, otherwise known as the 2025 Implementing Guidelines for Technical Assistance and Advisory Services.`
                    }}
                  />

                  {/* Date of Issuance */}
                  <div 
                    className="font-sans text-[11pt] mx-[8mm] my-5 z-10 text-left"
                    dangerouslySetInnerHTML={{
                      __html: `Issued on the <span class="font-bold text-black">${
                        form.issuanceDate 
                          ? form.issuanceDate.replace(/(\d+)(st|nd|rd|th)/, "$1<sup>$2</sup>") 
                          : "____________________"
                      }</span>`
                    }}
                  />

                  {/* Dynamic Signatory Section - shows image if default, otherwise renders editable text */}
                  {(() => {
                    const isDefaultSignatory = 
                      form.signatoryName.trim().replace(/\./g, "").toUpperCase() === "DR ROLAN J MALVAR" &&
                      form.signatoryTitle.trim().toUpperCase() === "DIRECTOR";

                    return isDefaultSignatory ? (
                      <div className="mt-6 mr-[12mm] self-end text-center min-w-[70mm] z-10">
                        <img src="/signatory-malvar.png" alt="Dr. Rolan J. Malvar Signature" className="h-[28mm] object-contain mx-auto" />
                      </div>
                    ) : (
                      <div className="mt-12 mr-[12mm] self-end text-center min-w-[70mm] z-10 flex flex-col items-center">
                        <div style={{ height: "18mm" }}></div>
                        <p className="font-sans text-[11.5pt] font-bold text-black m-0 leading-tight uppercase">
                          {form.signatoryName || "____________________"}
                        </p>
                        <p className="font-sans text-[10pt] italic text-[#444444] m-0 mt-1 leading-snug">
                          {form.signatoryTitle || "____________________"}
                        </p>
                      </div>
                    );
                  })()}

                  {/* Bottom Footer Address & Quality badges */}
                  <div className="footer mt-auto z-10 border-t border-gray-200 pt-2.5 flex items-end">
                    <div className="footer-left">
                      <p className="text-[7.5pt] text-[#666666] m-0 leading-normal">
                        PUP A. Mabini Campus, Anonas Street, Sta. Mesa, Manila 1016<br/>
                        Trunk Line: 335-1787 or 335-1777<br/>
                        Website: www.pup.edu.ph | Inquiries: https://bit.ly/PUPSINTA
                      </p>
                      <p 
                        className="font-serif text-[10pt] font-bold italic text-[#800000] tracking-[0.5px] m-0 mt-1"
                        dangerouslySetInnerHTML={{
                          __html: `THE COUNTRY'S 1<sup>st</sup> POLYTECHNIC U`
                        }}
                      />
                    </div>
                    
                    <div className="z-10 shrink-0">
                      <img src="/footer-badges.jpg" alt="Certifications" className="h-[16mm] object-contain block" />
                    </div>
                  </div>
                </div>
              </div>
            </div>

          </div>

          {/* Footer Controls */}
          <DialogFooter className="border-t border-border bg-muted/40 px-6 py-4 flex items-center justify-between shrink-0 space-y-0 gap-3">
            <span className="text-[10px] text-muted-foreground mr-auto hidden sm:inline">
              Note: PDFs generated are print-ready vector documents.
            </span>
            <div className="flex gap-2">
              <Button
                variant="outline"
                onClick={() => onOpenChange(false)}
                className="h-9 text-xs border-border hover:bg-muted"
              >
                Cancel
              </Button>
              {activity && (
                <Button
                  disabled={isUploading}
                  onClick={() => saveMutation.mutate()}
                  className="h-9 text-xs bg-primary text-primary-foreground hover:opacity-90 flex items-center gap-1.5 font-semibold"
                >
                  {isUploading ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Save className="h-4 w-4" />
                  )}
                  Save & Link to Activity
                </Button>
              )}
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Hidden iframe for native printing */}
      <iframe
        ref={printIframeRef}
        style={{ position: "absolute", width: "0px", height: "0px", border: "0px" }}
        title="print-frame"
      />
    </>
  );
}
