import type { ReportExport, ReportFormat } from '@hrms/shared';
import { useMutation } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { Button } from '../../components/button.tsx';
import { Notice } from '../../components/notice.tsx';
import { announce } from '../../lib/announce.ts';
import { messageOf } from '../../lib/api.ts';
import { refresh } from '../../lib/session.ts';

const NAMES: Record<ReportFormat, string> = { xlsx: 'Excel', pdf: 'PDF' };

export const fileAddress = (id: string) => `/api/v1/reports/exports/${id}/file`;

interface Props {
  formats?: ReportFormat[];
  label?: string;
  send: (format: ReportFormat) => Promise<unknown>;
}

/** Makes a file and downloads it. A large one is made in the background, and a notification says when. */
export function ExportButtons({ formats = ['xlsx', 'pdf'], label, send }: Props) {
  const make = useMutation({
    mutationFn: (format: ReportFormat) => send(format) as Promise<Pick<ReportExport, 'id' | 'state'>>,
    onSuccess: ({ id, state }) => {
      if (state === 'ready') window.location.assign(fileAddress(id));
      announce(state === 'ready' ? 'Your file is ready.' : 'This is a large report. We tell you when it is ready.');
      void refresh();
    },
  });
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-3">
        {formats.map((format) => (
          <Button key={format} look="plain" busy={make.isPending} onClick={() => make.mutate(format)}>
            <Download size={16} aria-hidden />
            {label ?? NAMES[format]}
          </Button>
        ))}
      </div>
      {make.error && <Notice kind="error">{messageOf(make.error)}</Notice>}
    </div>
  );
}
