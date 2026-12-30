#ifndef SB_CLOUDSTREAM_ADDON_H
#define SB_CLOUDSTREAM_ADDON_H

#include "cJSON.h"

void cloudstream_addon_start(void);
void cloudstream_addon_tick(void);
cJSON *cloudstream_addons_merge(cJSON *accountAddons);
int cloudstream_addon_is_local(const cJSON *addon);

#endif
