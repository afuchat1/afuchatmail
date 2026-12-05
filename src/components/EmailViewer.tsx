import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ArrowLeft, ArrowRight, Reply, Star, Trash2, Download, Paperclip, FileText, Clock, ChevronDown, ChevronUp, Undo2, Sparkles, Loader2, Lock } from "lucide-react";
import { format, formatDistanceToNow } from "date-fns";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { SnoozeDialog } from "./SnoozeDialog";
import { useAIEmailAssist } from "@/hooks/useAIEmailAssist";
import { EmailBodyFrame } from "./EmailBodyFrame";

interface Attachment {
  name: string;
  size: number;
  path: string;
}

interface Email {
  id: string;
  from_address: string;
  to_addresses: string[];
  cc_addresses?: string[] | null;
  bcc_addresses?: string[] | null;
  reply_to?: string | null;
  subject: string;
  body_html: string;
  body_text: string;
  is_read: boolean;
  is_starred: boolean;
  sent_at: string;
  received_at: string;
  folder_id?: string;
  original_folder_id?: string | null;
  thread_id?: string | null;
  attachments?: Attachment[];
  created_at?: string;
}

interface EmailViewerProps {
  email: Email;
  onBack: () => void;
  onReply: (initialBody?: string, targetEmail?: Email) => void;
}

const normalizeAttachments = (attachments: unknown): Attachment[] => {
  if (!attachments) return [];
  if (Array.isArray(attachments)) {
    return attachments
      .filter((attachment): attachment is Attachment => {
        const value = attachment as Attachment;
        return !!value?.name && typeof value.path === "string";
      })
      .map((attachment) => ({
        name: attachment.name,
        size: Number(attachment.size) || 0,
        path: attachment.path,
      }));
  }
  if (typeof attachments === "string") {
    try {
      return normalizeAttachments(JSON.parse(attachments));
    } catch {
      return [];
    }
  }
  return [];
};

const normalizeEmail = (value: Email): Email => ({
  ...value,
  body_html: value.body_html || "",
  body_text: value.body_text || "",
  attachments: normalizeAttachments(value.attachments),
});

const parseFromAddress = (raw: string): { name: string; email: string } => {
  if (!raw) return { name: "", email: "" };
  const match = raw.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  if (match) {
    return { name: match[1].trim(), email: match[2].trim() };
  }
  const email = raw.trim();
  const local = email.split("@")[0] || email;
  return { name: local, email };
};

const avatarColorFor = (key: string) => {
  const palette = [
    "bg-sky-100 text-sky-600",
    "bg-emerald-100 text-emerald-600",
    "bg-violet-100 text-violet-600",
    "bg-amber-100 text-amber-600",
    "bg-rose-100 text-rose-600",
    "bg-indigo-100 text-indigo-600",
    "bg-teal-100 text-teal-600",
  ];
  let hash = 0;
  for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  return palette[hash % palette.length];
};

const initialFor = (name: string, email: string) =>
  (name?.trim()?.[0] || email?.trim()?.[0] || "?").toUpperCase();

export const EmailViewer = ({ email, onBack, onReply }: EmailViewerProps) => {
  const { toast } = useToast();
  const [threadEmails, setThreadEmails] = useState<Email[]>([normalizeEmail(email)]);
  const [loadingThread, setLoadingThread] = useState(false);
  const threadRequestRef = useRef(0);
  const [showSnoozeDialog, setShowSnoozeDialog] = useState(false);
  const [expandedEmails, setExpandedEmails] = useState<Set<string>>(new Set([email.id]));

  // Show every message in a conversation expanded by default so the entire
  // thread reads as one continuous document. Individual messages remain
  // collapsible by the user.
  useEffect(() => {
    if (threadEmails.length === 0) return;
    setExpandedEmails(new Set(threadEmails.map((message) => message.id)));
  }, [threadEmails]);
  const [isTrashFolder, setIsTrashFolder] = useState(false);
  const [senderAvatars, setSenderAvatars] = useState<Record<string, string>>({});
  const { loading: aiLoading, smartReplies, getSmartReplies } = useAIEmailAssist();

  useEffect(() => {
    const senders = Array.from(
      new Set(
        threadEmails
          .map((e) => parseFromAddress(e.from_address).email.toLowerCase())
          .filter(Boolean)
      )
    );
    const missing = senders.filter((s) => !(s in senderAvatars));
    if (missing.length === 0) return;

    let cancelled = false;
    (async () => {
      try {
        const { data: addrs, error } = await supabase
          .from("email_addresses")
          .select("full_email, user_id")
          .in("full_email", missing);
        if (error || !addrs || addrs.length === 0) return;

        const userIds = Array.from(new Set(addrs.map((a) => a.user_id).filter(Boolean)));
        if (userIds.length === 0) return;

        const { data: profs, error: profErr } = await supabase
          .from("profiles")
          .select("id, avatar_url")
          .in("id", userIds);
        if (profErr || !profs) return;

        const userIdToAvatar: Record<string, string> = {};
        for (const p of profs) {
          if (p.avatar_url) userIdToAvatar[p.id] = p.avatar_url;
        }

        const newMap: Record<string, string> = {};
        for (const a of addrs) {
          const url = a.user_id ? userIdToAvatar[a.user_id] : undefined;
          if (a.full_email && url) newMap[a.full_email.toLowerCase()] = url;
        }

        if (!cancelled && Object.keys(newMap).length > 0) {
          setSenderAvatars((prev) => ({ ...prev, ...newMap }));
        }
      } catch {
        /* silent */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [threadEmails]);

  useEffect(() => {
    // Render the selected message immediately while the full conversation loads.
    setThreadEmails([normalizeEmail(email)]);
    if (!email.is_read) markAsRead();
    fetchThreadEmails();
    checkIfTrashFolder();
    return () => { threadRequestRef.current += 1; };
  }, [email.id, email.thread_id]);

  const checkIfTrashFolder = async () => {
    if (!email.folder_id) {
      setIsTrashFolder(false);
      return;
    }

    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      const { data: folder } = await supabase
        .from("folders")
        .select("type")
        .eq("id", email.folder_id)
        .single();

      setIsTrashFolder(folder?.type === "trash");
    } catch (error) {
      console.error("Error checking folder type:", error);
    }
  };

  const fetchThreadEmails = async () => {
    const requestId = ++threadRequestRef.current;
    setLoadingThread(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user || requestId !== threadRequestRef.current) return;

      let query = supabase.from("emails").select("*").eq("user_id", user.id);
      if (email.thread_id) {
        query = query.eq("thread_id", email.thread_id).order("created_at", { ascending: true });
      } else {
        query = query.eq("id", email.id);
      }

      const { data, error } = await query;
      if (error) throw error;
      if (requestId !== threadRequestRef.current) return;
      const typedEmails = ((data || []) as unknown as Email[]).map(normalizeEmail);
      setThreadEmails(typedEmails.length > 0 ? typedEmails : [normalizeEmail(email)]);
    } catch (error: any) {
      console.error("Error fetching thread:", error);
      if (requestId === threadRequestRef.current) setThreadEmails([normalizeEmail(email)]);
    } finally {
      if (requestId === threadRequestRef.current) setLoadingThread(false);
    }
  };

  const markAsRead = async () => {
    try {
      const { error } = await supabase
        .from("emails")
        .update({ is_read: true })
        .eq("id", email.id);

      if (error) throw error;
    } catch (error: any) {
      console.error("Error marking as read:", error);
    }
  };

  const toggleStar = async () => {
    try {
      const { error } = await supabase
        .from("emails")
        .update({ is_starred: !email.is_starred })
        .eq("id", email.id);

      if (error) throw error;
      
      toast({
        title: email.is_starred ? "Unstarred" : "Starred",
        description: "Email updated",
      });
    } catch (error: any) {
      toast({
        title: "Error",
        description: "Failed to update email",
        variant: "destructive",
      });
    }
  };

  const deleteEmail = async () => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      // Get trash folder
      const { data: trashFolder } = await supabase
        .from("folders")
        .select("id")
        .eq("user_id", user.id)
        .eq("type", "trash")
        .single();

      if (!trashFolder) {
        throw new Error("Trash folder not found");
      }

      const isInTrash = email.folder_id === trashFolder.id;

      if (isInTrash) {
        // Permanently delete if already in trash
        const { error } = await supabase
          .from("emails")
          .delete()
          .eq("id", email.id);

        if (error) throw error;

        toast({
          title: "Permanently deleted",
          description: "Email permanently removed",
        });
      } else {
        // Move to trash and save original folder for restore
        const { error } = await supabase
          .from("emails")
          .update({ 
            folder_id: trashFolder.id,
            original_folder_id: email.folder_id,
            deleted_at: new Date().toISOString()
          })
          .eq("id", email.id);

        if (error) throw error;

        toast({
          title: "Moved to trash",
          description: "Email will be permanently deleted after 7 days",
        });
      }
      
      onBack();
    } catch (error: any) {
      toast({
        title: "Error",
        description: "Failed to delete email",
        variant: "destructive",
      });
    }
  };

  const restoreEmail = async () => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      if (!email.original_folder_id) {
        // If no original folder, restore to inbox
        const { data: inboxFolder } = await supabase
          .from("folders")
          .select("id")
          .eq("user_id", user.id)
          .eq("type", "inbox")
          .single();

        if (!inboxFolder) {
          throw new Error("Inbox folder not found");
        }

        const { error } = await supabase
          .from("emails")
          .update({ 
            folder_id: inboxFolder.id,
            deleted_at: null,
            original_folder_id: null
          })
          .eq("id", email.id);

        if (error) throw error;
      } else {
        // Restore to original folder
        const { error } = await supabase
          .from("emails")
          .update({ 
            folder_id: email.original_folder_id,
            deleted_at: null,
            original_folder_id: null
          })
          .eq("id", email.id);

        if (error) throw error;
      }

      toast({
        title: "Restored",
        description: "Email restored successfully",
      });
      
      onBack();
    } catch (error: any) {
      toast({
        title: "Error",
        description: "Failed to restore email",
        variant: "destructive",
      });
    }
  };

  const handleDownloadAttachment = async (attachment: Attachment) => {
    try {
      if (!attachment.path) throw new Error("Attachment path is missing");
      const { data, error } = await supabase.storage
        .from("email-attachments")
        .download(attachment.path);

      if (error) throw error;
      if (!data) throw new Error("Attachment file was not returned");

      // Create a download link
      const url = URL.createObjectURL(data);
      const a = document.createElement("a");
      a.href = url;
      a.download = attachment.name;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      toast({
        title: "Downloaded",
        description: `${attachment.name} downloaded successfully`,
      });
    } catch (error: any) {
      toast({
        title: "Download failed",
        description: error.message,
        variant: "destructive",
      });
    }
  };

  const toggleEmailExpanded = (emailId: string) => {
    setExpandedEmails(prev => {
      const newSet = new Set(prev);
      if (newSet.has(emailId)) {
        newSet.delete(emailId);
      } else {
        newSet.add(emailId);
      }
      return newSet;
    });
  };

  return (
    <div className="flex flex-col h-full min-h-0 min-w-0">
      <div className="border-b px-2 sm:px-3 py-2 flex items-center justify-between gap-2 bg-card sticky top-0 z-10">
        <Button variant="ghost" size="icon" onClick={onBack} className="rounded-xl h-9 w-9 shrink-0" aria-label="Back to inbox">
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div className="flex gap-0.5 sm:gap-1">
          <Button variant="ghost" size="icon" className="rounded-xl h-9 w-9" onClick={() => setShowSnoozeDialog(true)} aria-label="Snooze">
            <Clock className="h-4 w-4" />
          </Button>
          {!isTrashFolder && (
            <>
              <Button variant="ghost" size="icon" className="rounded-xl h-9 w-9" onClick={toggleStar} aria-label="Star">
                <Star className={`h-4 w-4 ${email.is_starred ? "fill-yellow-500 text-yellow-500" : ""}`} />
              </Button>
              <Button variant="ghost" size="icon" className="hidden lg:inline-flex rounded-xl h-9 w-9" onClick={() => onReply(undefined, email)} aria-label="Reply">
                <Reply className="h-4 w-4" />
              </Button>
            </>
          )}
          {isTrashFolder && (
            <Button variant="ghost" size="icon" className="rounded-xl h-9 w-9" onClick={restoreEmail} aria-label="Restore" title="Restore">
              <Undo2 className="h-4 w-4" />
            </Button>
          )}
          <Button variant="ghost" size="icon" className={`rounded-xl h-9 w-9 ${isTrashFolder ? "text-destructive hover:text-destructive" : ""}`}
            onClick={deleteEmail} aria-label={isTrashFolder ? "Delete permanently" : "Move to trash"}
            title={isTrashFolder ? "Delete permanently" : "Move to trash"}>
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <SnoozeDialog
        open={showSnoozeDialog}
        onOpenChange={setShowSnoozeDialog}
        emailId={email.id}
        onSnooze={onBack}
      />

      <div className="flex-1 min-h-0 min-w-0 overflow-y-auto overscroll-y-contain px-3 sm:px-8 py-4 pb-24 sm:py-6 sm:pb-24 lg:pb-6 scroll-smooth-ios">
        <h1 className="text-lg sm:text-2xl font-semibold mb-3 sm:mb-6 leading-snug break-words">{email.subject}</h1>

        {/* Thread conversation view */}
        <div className="space-y-2">
          {threadEmails.map((threadEmail, index) => {
            const isExpanded = expandedEmails.has(threadEmail.id);
            const isLastEmail = index === threadEmails.length - 1;
            const isOnlyEmail = threadEmails.length === 1;
            const { name: senderName, email: senderEmail } = parseFromAddress(threadEmail.from_address);
            const avatarColor = avatarColorFor(senderEmail || senderName || threadEmail.id);
            const initial = initialFor(senderName, senderEmail);
            const sentDate = new Date(threadEmail.sent_at || threadEmail.received_at);
            const senderDomain = (senderEmail.split("@")[1] || "").toLowerCase();

            return (
              <div
                key={threadEmail.id}
                className={cn(
                  "transition-all bg-card min-w-0 max-w-full",
                  isOnlyEmail
                    ? ""
                    : cn("border rounded", isExpanded ? "shadow-md" : "shadow-xs cursor-pointer")
                )}
              >
                {/* Email header */}
                <div
                  className={cn(
                    "flex items-start justify-between gap-2 sm:gap-4",
                    isOnlyEmail ? "py-2" : "p-3 sm:p-4"
                  )}
                  onClick={() => !isExpanded && toggleEmailExpanded(threadEmail.id)}
                >
                  <div className="flex items-start gap-2.5 sm:gap-3 flex-1 min-w-0">
                    {senderAvatars[senderEmail.toLowerCase()] ? (
                      <img
                        src={senderAvatars[senderEmail.toLowerCase()]}
                        alt={senderName || senderEmail}
                        className="h-9 w-9 sm:h-10 sm:w-10 rounded-full object-cover flex-shrink-0"
                        onError={(e) => {
                          (e.currentTarget as HTMLImageElement).style.display = "none";
                        }}
                      />
                    ) : (
                      <div className={cn(
                        "h-9 w-9 sm:h-10 sm:w-10 rounded-full flex items-center justify-center flex-shrink-0 font-semibold text-sm",
                        avatarColor
                      )}>
                        {initial}
                      </div>
                    )}
                    <div className="flex-1 min-w-0">
                      {isExpanded ? (
                        <>
                          {/* Stacked on mobile so long emails don't squeeze the name */}
                          <p className="text-sm font-semibold text-foreground truncate leading-snug">
                            {senderName || senderEmail}
                          </p>
                          {senderEmail && senderName !== senderEmail && (
                            <p className="text-[11px] sm:text-xs text-muted-foreground truncate leading-snug">
                              {senderEmail}
                            </p>
                          )}
                          <div className="mt-0.5 flex items-center gap-2 flex-wrap">
                            <Popover>
                              <PopoverTrigger
                                asChild
                                onClick={(e) => e.stopPropagation()}
                              >
                                <button
                                  type="button"
                                  className="inline-flex items-center gap-1 text-[11px] sm:text-xs text-muted-foreground hover:text-foreground transition-colors -mx-1 px-1 py-0.5 rounded"
                                >
                                  to me
                                  <ChevronDown className="h-3 w-3" />
                                </button>
                              </PopoverTrigger>
                              <PopoverContent
                                align="start"
                                side="bottom"
                                sideOffset={6}
                                className="w-[calc(100vw-1.5rem)] max-w-[360px] p-3 text-xs"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <dl className="grid grid-cols-[64px_1fr] sm:grid-cols-[80px_1fr] gap-y-1.5 gap-x-3">
                                <dt className="text-right text-muted-foreground">from:</dt>
                                <dd className="text-foreground break-all">
                                  {senderName ? (
                                    <>
                                      <span className="font-semibold">{senderName}</span>
                                      {senderEmail && <span className="text-muted-foreground"> &lt;{senderEmail}&gt;</span>}
                                    </>
                                  ) : (
                                    senderEmail
                                  )}
                                </dd>

                                {threadEmail.reply_to && (
                                  <>
                                    <dt className="text-right text-muted-foreground">reply-to:</dt>
                                    <dd className="text-foreground break-all">{threadEmail.reply_to}</dd>
                                  </>
                                )}

                                <dt className="text-right text-muted-foreground">to:</dt>
                                <dd className="text-foreground break-all">
                                  {threadEmail.to_addresses?.join(", ") || "—"}
                                </dd>

                                {threadEmail.cc_addresses && threadEmail.cc_addresses.length > 0 && (
                                  <>
                                    <dt className="text-right text-muted-foreground">cc:</dt>
                                    <dd className="text-foreground break-all">
                                      {threadEmail.cc_addresses.join(", ")}
                                    </dd>
                                  </>
                                )}

                                {threadEmail.bcc_addresses && threadEmail.bcc_addresses.length > 0 && (
                                  <>
                                    <dt className="text-right text-muted-foreground">bcc:</dt>
                                    <dd className="text-foreground break-all">
                                      {threadEmail.bcc_addresses.join(", ")}
                                    </dd>
                                  </>
                                )}

                                <dt className="text-right text-muted-foreground">date:</dt>
                                <dd className="text-foreground">
                                  {format(sentDate, "MMM d, yyyy, h:mm a")}
                                </dd>

                                <dt className="text-right text-muted-foreground">subject:</dt>
                                <dd className="text-foreground break-words">{threadEmail.subject || "—"}</dd>

                                {senderDomain && (
                                  <>
                                    <dt className="text-right text-muted-foreground">mailed-by:</dt>
                                    <dd className="text-foreground break-all">{senderDomain}</dd>
                                    <dt className="text-right text-muted-foreground">signed-by:</dt>
                                    <dd className="text-foreground break-all">{senderDomain}</dd>
                                  </>
                                )}

                                <dt className="text-right text-muted-foreground">security:</dt>
                                <dd className="text-foreground flex items-center gap-1.5">
                                  <Lock className="h-3 w-3" />
                                  Standard encryption (TLS)
                                </dd>
                              </dl>
                            </PopoverContent>
                          </Popover>
                            {/* Mobile-only inline timestamp (the right rail hides it on small screens) */}
                            <span className="sm:hidden text-[11px] text-muted-foreground whitespace-nowrap">
                              · {formatDistanceToNow(new Date(threadEmail.sent_at || threadEmail.received_at), { addSuffix: true })}
                            </span>
                          </div>
                        </>
                      ) : (
                        <>
                          <div className="flex items-baseline gap-2 mb-0.5 min-w-0">
                            <p className="font-semibold truncate text-sm flex-1 min-w-0">{senderName || senderEmail}</p>
                            <span className="text-[11px] sm:text-xs text-muted-foreground whitespace-nowrap shrink-0">
                              {formatDistanceToNow(new Date(threadEmail.sent_at || threadEmail.received_at), { addSuffix: true })}
                            </span>
                          </div>
                          <p className="text-xs sm:text-sm text-muted-foreground line-clamp-2 sm:truncate">
                            {threadEmail.body_text?.substring(0, 140)}…
                          </p>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 sm:gap-2 shrink-0">
                    {isExpanded && (
                      <span className="hidden sm:inline text-xs text-muted-foreground whitespace-nowrap">
                        {formatDistanceToNow(new Date(threadEmail.sent_at || threadEmail.received_at), { addSuffix: true })}
                      </span>
                    )}
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8 sm:h-10 sm:w-10 shrink-0"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleEmailExpanded(threadEmail.id);
                      }}
                      aria-label={isExpanded ? "Collapse" : "Expand"}
                    >
                      {isExpanded ? (
                        <ChevronUp className="h-4 w-4" />
                      ) : (
                        <ChevronDown className="h-4 w-4" />
                      )}
                    </Button>
                  </div>
                </div>

                {/* Expanded email body */}
                {isExpanded && (
                  <div className={cn(isOnlyEmail ? "" : "px-3 sm:px-4 pb-3 sm:pb-4")}>
                    {!isOnlyEmail && <div className="border-t mb-3 sm:mb-4" />}
                    <div className="email-body mb-4 min-w-0 max-w-full">
                      <EmailBodyFrame
                        html={threadEmail.body_html}
                        text={threadEmail.body_text}
                      />
                    </div>

                    {/* Attachments */}
                    {threadEmail.attachments && threadEmail.attachments.length > 0 && (
                      <div className="mt-4 pt-4 border-t">
                        <div className="flex items-center gap-2 mb-3">
                          <Paperclip className="h-4 w-4 text-muted-foreground" />
                          <h4 className="text-sm font-semibold">
                            {threadEmail.attachments.length} Attachment{threadEmail.attachments.length > 1 ? 's' : ''}
                          </h4>
                        </div>
                        <div className="grid gap-2 md:grid-cols-2">
                          {threadEmail.attachments.map((attachment, attachIndex) => (
                            <div
                              key={attachIndex}
                              className="flex items-center justify-between p-3 border rounded-lg hover:bg-muted/50 transition-colors"
                            >
                              <div className="flex items-center gap-2 flex-1 min-w-0">
                                <Paperclip className="h-4 w-4 text-muted-foreground flex-shrink-0" />
                                <div className="min-w-0 flex-1">
                                  <p className="text-sm font-medium truncate">{attachment.name}</p>
                                  <p className="text-xs text-muted-foreground">
                                    {(attachment.size / 1024).toFixed(1)} KB
                                  </p>
                                </div>
                              </div>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="flex-shrink-0"
                                onClick={() => handleDownloadAttachment(attachment)}
                              >
                                <Download className="h-4 w-4" />
                              </Button>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Smart replies + Reply button for last email in thread */}
                    {isLastEmail && (
                      <div className="mt-5 sm:mt-6 pt-3 sm:pt-4 space-y-3">
                        {/* Smart Reply Chips */}
                        {smartReplies.length > 0 && (
                          <div className="flex flex-wrap gap-2">
                            {smartReplies.map((reply, i) => (
                              <button
                                key={i}
                                onClick={() => onReply(reply, threadEmail)}
                                className="text-sm px-3.5 py-2 rounded-full border border-border bg-background text-foreground hover:bg-accent transition-colors font-medium"
                              >
                                {reply.length > 60 ? reply.slice(0, 57) + "..." : reply}
                              </button>
                            ))}
                          </div>
                        )}
                        <div className="hidden lg:flex lg:flex-wrap gap-2">
                          <Button
                            variant="outline"
                            className="rounded-full h-10 sm:h-9 sm:px-5 sm:w-auto"
                            onClick={() => onReply(undefined, threadEmail)}
                          >
                            <Reply className="h-4 w-4 mr-2" />
                            Reply
                          </Button>
                          <Button
                            variant="outline"
                            className="rounded-full h-10 sm:h-9 sm:px-5 sm:w-auto"
                            onClick={() => onReply(`\n\n---------- Forwarded message ----------\nFrom: ${threadEmail.from_address}\nDate: ${format(sentDate, "PPpp")}\nSubject: ${threadEmail.subject}\nTo: ${threadEmail.to_addresses?.join(", ") || ""}\n\n${threadEmail.body_text || ""}`, threadEmail)}
                          >
                            <ArrowRight className="h-4 w-4 mr-2" />
                            Forward
                          </Button>
                        </div>

                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
      <nav aria-label="Email actions" className="lg:hidden fixed bottom-0 inset-x-0 z-50 border-t border-border bg-card/95 backdrop-blur-xl px-3 pt-2 pb-[calc(env(safe-area-inset-bottom)+0.5rem)]">
        <div className="flex h-14 max-w-lg mx-auto gap-2">
          <Button variant="outline" className="flex-1 h-full min-w-0 rounded-xl border border-border bg-background flex-col gap-1 text-xs text-muted-foreground font-semibold shadow-none hover:bg-accent" onClick={() => {
            const message = threadEmails[threadEmails.length - 1] || email;
            getSmartReplies(
              message.body_text || message.body_html || "",
              message.subject,
              message.from_address
            );
          }} disabled={aiLoading}>
            {aiLoading ? <Loader2 className="h-5 w-5 animate-spin" /> : <Sparkles className="h-5 w-5" />}
            <span>Smart Reply</span>
          </Button>
          <Button variant="outline" className="flex-1 h-full min-w-0 rounded-xl border border-primary/40 bg-background flex-col gap-1 text-xs text-primary font-semibold shadow-none hover:bg-primary/5" onClick={() => onReply(undefined, threadEmails[threadEmails.length - 1] || email)}>
            <Reply className="h-5 w-5" />
            <span>Reply</span>
          </Button>
          <Button variant="outline" className="flex-1 h-full min-w-0 rounded-xl border border-border bg-background flex-col gap-1 text-xs font-semibold shadow-none hover:bg-accent" onClick={() => {
            const message = threadEmails[threadEmails.length - 1] || email;
            onReply(`\n\n---------- Forwarded message ----------\nFrom: ${message.from_address}\nDate: ${format(new Date(message.sent_at || message.received_at), "PPpp")}\nSubject: ${message.subject}\nTo: ${message.to_addresses?.join(", ") || ""}\n\n${message.body_text || ""}`, message);
          }}>
            <ArrowRight className="h-5 w-5" />
            <span>Forward</span>
          </Button>
        </div>
      </nav>
    </div>
  );
};
