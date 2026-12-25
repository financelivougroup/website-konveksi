/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: ["class"],
  // Efek sorot hanya berlaku di perangkat yang benar-benar bisa menyorot.
  // Tanpa ini tombol di HP tetap abu-abu setelah jari diangkat.
  future: { hoverOnlyWhenSupported: true },
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['var(--font-sans)'],
        heading: ['var(--font-heading)'],
      },
      colors: {
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        primary: {
          DEFAULT: "hsl(var(--primary))",
          foreground: "hsl(var(--primary-foreground))",
        },
        secondary: {
          DEFAULT: "hsl(var(--secondary))",
          foreground: "hsl(var(--secondary-foreground))",
        },
        destructive: {
          DEFAULT: "hsl(var(--destructive) / <alpha-value>)",
          foreground: "hsl(var(--destructive-foreground) / <alpha-value>)",
        },
        /* Token semantik tambahan ReUI. */
        success: {
          DEFAULT: "hsl(var(--success))",
          foreground: "hsl(var(--success-foreground))",
        },
        warning: {
          DEFAULT: "hsl(var(--warning))",
          foreground: "hsl(var(--warning-foreground))",
        },
        info: {
          DEFAULT: "hsl(var(--info))",
          foreground: "hsl(var(--info-foreground))",
        },
        invert: {
          DEFAULT: "hsl(var(--invert))",
          foreground: "hsl(var(--invert-foreground))",
        },
        chart: {
          1: "hsl(var(--chart-1))",
          2: "hsl(var(--chart-2))",
          3: "hsl(var(--chart-3))",
          4: "hsl(var(--chart-4))",
          5: "hsl(var(--chart-5))",
        },
        muted: {
          DEFAULT: "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        accent: {
          DEFAULT: "hsl(var(--accent))",
          foreground: "hsl(var(--accent-foreground))",
        },
        popover: {
          DEFAULT: "hsl(var(--popover))",
          foreground: "hsl(var(--popover-foreground))",
        },
        card: {
          DEFAULT: "hsl(var(--card))",
          foreground: "hsl(var(--card-foreground))",
        },
        sidebar: {
          DEFAULT: "hsl(var(--sidebar-background))",
          foreground: "hsl(var(--sidebar-foreground))",
          primary: "hsl(var(--sidebar-primary))",
          "primary-foreground": "hsl(var(--sidebar-primary-foreground))",
          accent: "hsl(var(--sidebar-accent))",
          "accent-foreground": "hsl(var(--sidebar-accent-foreground))",
          border: "hsl(var(--sidebar-border))",
          ring: "hsl(var(--sidebar-ring))",
        },
      },
      borderRadius: {
        xl: "calc(var(--radius) + 4px)",
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
        xs: "calc(var(--radius) - 6px)",
      },
      boxShadow: {
        xs: "0 1px 2px 0 rgb(0 0 0 / 0.05)",
      },
      /* Satu kurva untuk semua gerakan: `out` untuk yang muncul, `in-out` untuk
         yang berpindah tempat, bawaan (`ease`) untuk pergantian warna. */
      transitionTimingFunction: {
        DEFAULT: "ease",
        out: "cubic-bezier(0.23, 1, 0.32, 1)",
        "in-out": "cubic-bezier(0.77, 0, 0.175, 1)",
        drawer: "cubic-bezier(0.32, 0.72, 0, 1)",
      },
      /* `scale` ikut di sini supaya reaksi tekan tombol (lihat index.css) halus
         juga di tombol yang hanya memakai `transition-colors`. */
      transitionProperty: {
        DEFAULT: "color, background-color, border-color, text-decoration-color, fill, stroke, opacity, box-shadow, transform, scale, filter, backdrop-filter",
        colors: "color, background-color, border-color, text-decoration-color, fill, stroke, scale",
      },
      keyframes: {
        "accordion-down": {
          from: { height: "0" },
          to: { height: "var(--radix-accordion-content-height)" },
        },
        "accordion-up": {
          from: { height: "var(--radix-accordion-content-height)" },
          to: { height: "0" },
        },
        /* Dialog memakai properti `scale`, bukan `transform`: posisinya sendiri
           diatur lewat `transform`, dan menganimasikan keduanya sekaligus
           membuat dialog meluncur dari kanan bawah. */
        "dialog-in": { from: { opacity: "0", scale: "var(--dialog-scale, 0.97)" } },
        "dialog-out": { to: { opacity: "0", scale: "var(--dialog-scale, 0.97)" } },
        "caret-blink": {
          "0%,70%,100%": { opacity: "1" },
          "20%,50%": { opacity: "0" },
        },
      },
      animation: {
        "accordion-down": "accordion-down 200ms cubic-bezier(0.23, 1, 0.32, 1)",
        "accordion-up": "accordion-up 150ms cubic-bezier(0.23, 1, 0.32, 1)",
        "dialog-in": "dialog-in 200ms cubic-bezier(0.23, 1, 0.32, 1)",
        "dialog-out": "dialog-out 150ms cubic-bezier(0.23, 1, 0.32, 1)",
        "caret-blink": "caret-blink 1.25s ease-out infinite",
      },
    },
  },
  plugins: [
    require("tailwindcss-animate"),
    // Kelas Tailwind v4 yang dipakai komponen bawaan; di v3 tidak ada artinya.
    require("tailwindcss/plugin")(({ addUtilities, addVariant }) => {
      addVariant("pointer-coarse", "@media (pointer: coarse)");
      addUtilities({
        ".outline-hidden": { outline: "2px solid transparent", "outline-offset": "2px" },
      });
    }),
  ],
}