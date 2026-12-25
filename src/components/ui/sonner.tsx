"use client"

import { CircleAlert, CircleCheck, Info, LoaderCircle } from "lucide-react"
import { useTheme } from "next-themes"
import { Toaster as Sonner } from "sonner"

type ToasterProps = React.ComponentProps<typeof Sonner>

const Toaster = ({ ...props }: ToasterProps) => {
  const { theme = "system" } = useTheme()

  return (
    <Sonner
      theme={theme as ToasterProps["theme"]}
      // Di bawah baris judul: tidak menutupi tombol halaman maupun tombol Simpan dialog.
      position="top-right"
      offset={{ top: 52, right: 12 }}
      mobileOffset={{ top: 8, left: 8, right: 8 }}
      className="toaster group pointer-events-auto"
      // Sonner memasang tumpukan huruf sistemnya sendiri di elemen ini.
      style={{ fontFamily: 'var(--font-sans)' }}
      icons={{
        success: <CircleCheck className="size-4 text-emerald-600 dark:text-emerald-400" />,
        error: <CircleAlert className="size-4 text-red-600 dark:text-red-400" />,
        info: <Info className="size-4 text-muted-foreground" />,
        loading: <LoaderCircle className="size-4 animate-spin text-muted-foreground" />,
      }}
      toastOptions={{
        classNames: {
          toast:
            "group toast group-[.toaster]:items-start group-[.toaster]:rounded-lg group-[.toaster]:border-border group-[.toaster]:bg-background group-[.toaster]:text-[13px] group-[.toaster]:text-foreground group-[.toaster]:shadow-lg",
          icon: "group-[.toast]:mt-px",
          title: "group-[.toast]:font-medium group-[.toast]:leading-[18px]",
          description: "group-[.toast]:text-muted-foreground",
          actionButton: "group-[.toast]:bg-primary group-[.toast]:text-primary-foreground",
          cancelButton: "group-[.toast]:bg-muted group-[.toast]:text-muted-foreground",
        },
      }}
      {...props}
    />
  )
}

export { Toaster }
